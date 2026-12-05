// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title TribunPredict
/// @notice Second-by-second yes/no markets on a football match. An oracle opens a market when a
/// moment of danger starts (an attack reaching the box, a corner, a penalty), betting locks before
/// the moment is decided, and the oracle resolves it with what happened.
///
/// Pricing is parimutuel: everyone on the winning side shares the whole pool, minus a 2% fee,
/// in proportion to their stake. The house seeds both sides with a small amount split by the
/// model's prior, so a market shows sensible odds from its first second; the seed wins or loses
/// like any other stake. If nobody stands on the winning side, the market is void and every
/// stake is refunded.
contract TribunPredict is ReentrancyGuard {
    enum State {
        None,
        Open,
        Locked,
        Resolved,
        Void
    }

    struct Market {
        State state;
        bool outcome; // true = yes
        uint64 lockAt; // unix seconds; betting also stops here if the lock transaction is late
        uint128 yesPool; // includes the house seed
        uint128 noPool;
        uint128 seedYes;
        uint128 seedNo;
    }

    uint256 public constant FEE_BPS = 200; // 2%

    address public owner;
    address public oracle;
    uint256 public house; // seed money and fees available to the house
    uint256 public seed = 0.05 ether; // total seed per market
    uint256 public maxBet = 1 ether;

    mapping(uint256 => Market) public markets;
    mapping(uint256 => mapping(address => uint256)) public yesStake;
    mapping(uint256 => mapping(address => uint256)) public noStake;
    mapping(uint256 => mapping(address => bool)) public claimed;

    event MarketOpened(uint256 indexed id, uint64 lockAt, uint16 priorBps, uint256 yesPool, uint256 noPool);
    event BetPlaced(uint256 indexed id, address indexed user, bool yes, uint256 amount, uint256 yesPool, uint256 noPool);
    event MarketLocked(uint256 indexed id);
    event MarketResolved(uint256 indexed id, bool outcome, uint256 yesPool, uint256 noPool);
    event MarketVoided(uint256 indexed id);
    event Claimed(address indexed user, uint256 amount, uint256 markets);
    event HouseFunded(address indexed from, uint256 amount);

    error NotOwner();
    error NotOracle();
    error BadState();
    error Closed();
    error BadAmount();
    error TransferFailed();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyOracle() {
        if (msg.sender != oracle) revert NotOracle();
        _;
    }

    constructor(address oracle_) {
        owner = msg.sender;
        oracle = oracle_;
    }

    // ---- Admin --------------------------------------------------------------------------------

    function setOracle(address oracle_) external onlyOwner {
        oracle = oracle_;
    }

    function setLimits(uint256 seed_, uint256 maxBet_) external onlyOwner {
        seed = seed_;
        maxBet = maxBet_;
    }

    function fundHouse() external payable {
        house += msg.value;
        emit HouseFunded(msg.sender, msg.value);
    }

    receive() external payable {
        house += msg.value;
        emit HouseFunded(msg.sender, msg.value);
    }

    function withdrawHouse(uint256 amount, address to) external onlyOwner {
        if (amount > house) revert BadAmount();
        house -= amount;
        (bool ok, ) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    // ---- Oracle -------------------------------------------------------------------------------

    /// @param id         market id chosen by the oracle (replay round << 32 | market number)
    /// @param window     seconds until betting closes
    /// @param priorBps   the model's probability of "yes", in basis points
    function open(uint256 id, uint64 window, uint16 priorBps) external onlyOracle {
        Market storage m = markets[id];
        if (m.state != State.None) revert BadState();
        if (priorBps == 0 || priorBps >= 10_000) revert BadAmount();
        uint256 s = seed <= house ? seed : house;
        uint128 sy = uint128((s * priorBps) / 10_000);
        uint128 sn = uint128(s - sy);
        house -= s;
        m.state = State.Open;
        m.lockAt = uint64(block.timestamp) + window;
        m.yesPool = sy;
        m.noPool = sn;
        m.seedYes = sy;
        m.seedNo = sn;
        emit MarketOpened(id, m.lockAt, priorBps, sy, sn);
    }

    function lock(uint256 id) external onlyOracle {
        Market storage m = markets[id];
        if (m.state != State.Open) revert BadState();
        m.state = State.Locked;
        emit MarketLocked(id);
    }

    function resolve(uint256 id, bool outcome) external onlyOracle {
        Market storage m = markets[id];
        if (m.state != State.Open && m.state != State.Locked) revert BadState();
        uint256 win = outcome ? m.yesPool : m.noPool;
        if (win == 0) {
            _void(id, m);
            return;
        }
        m.state = State.Resolved;
        m.outcome = outcome;
        uint256 total = uint256(m.yesPool) + m.noPool;
        uint256 fee = (total * FEE_BPS) / 10_000;
        uint256 seedWin = outcome ? m.seedYes : m.seedNo;
        house += fee + (seedWin * (total - fee)) / win;
        emit MarketResolved(id, outcome, m.yesPool, m.noPool);
    }

    /// @notice Cancel a market (e.g. the replay jumped past it). Everyone gets their stake back.
    function voidMarket(uint256 id) external onlyOracle {
        Market storage m = markets[id];
        if (m.state != State.Open && m.state != State.Locked) revert BadState();
        _void(id, m);
    }

    function _void(uint256 id, Market storage m) private {
        m.state = State.Void;
        house += uint256(m.seedYes) + m.seedNo;
        emit MarketVoided(id);
    }

    // ---- Players ------------------------------------------------------------------------------

    function bet(uint256 id, bool yes) external payable nonReentrant {
        Market storage m = markets[id];
        if (m.state != State.Open || block.timestamp >= m.lockAt) revert Closed();
        uint256 mine = yesStake[id][msg.sender] + noStake[id][msg.sender];
        if (msg.value == 0 || mine + msg.value > maxBet) revert BadAmount();
        if (yes) {
            yesStake[id][msg.sender] += msg.value;
            m.yesPool += uint128(msg.value);
        } else {
            noStake[id][msg.sender] += msg.value;
            m.noPool += uint128(msg.value);
        }
        emit BetPlaced(id, msg.sender, yes, msg.value, m.yesPool, m.noPool);
    }

    /// @notice What `user` would receive from market `id` right now (0 until it is settled).
    function payout(uint256 id, address user) public view returns (uint256) {
        if (claimed[id][user]) return 0;
        Market storage m = markets[id];
        if (m.state == State.Void) return yesStake[id][user] + noStake[id][user];
        if (m.state != State.Resolved) return 0;
        uint256 stake = m.outcome ? yesStake[id][user] : noStake[id][user];
        if (stake == 0) return 0;
        uint256 total = uint256(m.yesPool) + m.noPool;
        uint256 win = m.outcome ? m.yesPool : m.noPool;
        return (stake * (total - (total * FEE_BPS) / 10_000)) / win;
    }

    function claim(uint256[] calldata ids) external nonReentrant {
        uint256 sum;
        uint256 n;
        for (uint256 i; i < ids.length; i++) {
            uint256 p = payout(ids[i], msg.sender);
            if (p == 0) continue;
            claimed[ids[i]][msg.sender] = true;
            sum += p;
            n++;
        }
        if (sum == 0) return;
        (bool ok, ) = msg.sender.call{value: sum}("");
        if (!ok) revert TransferFailed();
        emit Claimed(msg.sender, sum, n);
    }
}
