// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Checkpoints} from "@openzeppelin/contracts/utils/structs/Checkpoints.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title TribunMarket
/// @notice Live in-match player shares. Each player has a linear bonding curve; every
///         trade pays a fee into a prize pool, and match events (goal, assist, ...) pay a
///         share of that pool to the player's holders as of a block shortly before the
///         event was posted, so buying after seeing the goal on TV earns nothing.
contract TribunMarket is ReentrancyGuard {
    using Checkpoints for Checkpoints.Trace208;

    // ---- Parameters -------------------------------------------------------------------

    /// @notice Price of the first share.
    uint256 public constant BASE_PRICE = 0.01 ether;
    /// @notice Price increase per share already in supply.
    uint256 public constant SLOPE = 0.0005 ether;
    /// @notice Fee on every buy and sell, in basis points, paid into the prize pool.
    uint256 public constant FEE_BPS = 300;
    /// @notice Dividends use balances this many blocks before the event is posted (~10 s at 400 ms).
    uint48 public constant SNAPSHOT_DELAY = 25;

    enum EventKind {
        Goal,
        Assist,
        Save,
        CleanSheet,
        YellowCard,
        RedCard,
        OwnGoal
    }

    enum MatchStatus {
        None,
        Scheduled,
        Live,
        Ended
    }

    struct Player {
        bool exists;
        uint256 supply;
        uint256 reserve;
    }

    struct Distribution {
        uint48 snapshotBlock;
        uint208 supplyAtSnapshot;
        uint256 amount;
    }

    // ---- State ------------------------------------------------------------------------

    address public owner;
    address public oracle;
    uint256 public prizePool;

    mapping(uint256 => Player) public players;
    uint256[] public playerIds;

    mapping(uint256 => mapping(address => Checkpoints.Trace208)) private _balances;
    mapping(uint256 => Checkpoints.Trace208) private _supplyHistory;

    mapping(uint256 => Distribution[]) private _distributions;
    mapping(uint256 => mapping(address => uint256)) public nextClaimIndex;

    mapping(uint256 => MatchStatus) public matchStatus;
    mapping(uint256 => mapping(uint256 => bool)) public inMatch;

    // ---- Events -----------------------------------------------------------------------

    event PlayerRegistered(uint256 indexed playerId, string name, string team, string position);
    event Trade(
        uint256 indexed playerId,
        address indexed trader,
        bool isBuy,
        uint256 amount,
        uint256 value,
        uint256 fee,
        uint256 newSupply,
        uint256 newPrice
    );
    event MatchCreated(uint256 indexed matchId, uint256[] playerIds);
    event MatchStatusChanged(uint256 indexed matchId, MatchStatus status);
    event MatchEvent(
        uint256 indexed matchId,
        uint256 indexed playerId,
        EventKind kind,
        uint16 minute,
        uint256 dividend,
        uint256 snapshotBlock,
        uint256 eligibleSupply
    );
    event Claimed(address indexed user, uint256 indexed playerId, uint256 amount);
    event PoolFunded(address indexed from, uint256 amount);
    event OracleChanged(address oracle);

    // ---- Errors -----------------------------------------------------------------------

    error NotOwner();
    error NotOracle();
    error UnknownPlayer(uint256 playerId);
    error PlayerExists(uint256 playerId);
    error ZeroAmount();
    error SlippageExceeded(uint256 actual, uint256 limit);
    error InsufficientPayment(uint256 required, uint256 sent);
    error InsufficientShares(uint256 held, uint256 requested);
    error MatchNotLive(uint256 matchId);
    error PlayerNotInMatch(uint256 matchId, uint256 playerId);
    error BadStatus();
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
        emit OracleChanged(oracle_);
    }

    // ---- Admin ------------------------------------------------------------------------

    function setOracle(address oracle_) external onlyOwner {
        oracle = oracle_;
        emit OracleChanged(oracle_);
    }

    function registerPlayers(
        uint256[] calldata ids,
        string[] calldata names,
        string[] calldata teams,
        string[] calldata positions
    ) external onlyOwner {
        for (uint256 i = 0; i < ids.length; i++) {
            if (players[ids[i]].exists) revert PlayerExists(ids[i]);
            players[ids[i]].exists = true;
            playerIds.push(ids[i]);
            emit PlayerRegistered(ids[i], names[i], teams[i], positions[i]);
        }
    }

    function createMatch(uint256 matchId, uint256[] calldata ids) external onlyOwner {
        if (matchStatus[matchId] != MatchStatus.None) revert BadStatus();
        for (uint256 i = 0; i < ids.length; i++) {
            if (!players[ids[i]].exists) revert UnknownPlayer(ids[i]);
            inMatch[matchId][ids[i]] = true;
        }
        matchStatus[matchId] = MatchStatus.Scheduled;
        emit MatchCreated(matchId, ids);
        emit MatchStatusChanged(matchId, MatchStatus.Scheduled);
    }

    /// @notice Owner or oracle moves a match Scheduled -> Live -> Ended.
    function setMatchStatus(uint256 matchId, MatchStatus status) external {
        if (msg.sender != owner && msg.sender != oracle) revert NotOracle();
        MatchStatus current = matchStatus[matchId];
        bool ok = (current == MatchStatus.Scheduled && status == MatchStatus.Live)
            || (current == MatchStatus.Live && status == MatchStatus.Ended);
        if (!ok) revert BadStatus();
        matchStatus[matchId] = status;
        emit MatchStatusChanged(matchId, status);
    }

    /// @notice Anyone can add to the prize pool (sponsor seed for the demo).
    function fundPool() external payable {
        prizePool += msg.value;
        emit PoolFunded(msg.sender, msg.value);
    }

    // ---- Pricing ----------------------------------------------------------------------

    /// @dev Sum of prices for shares numbered [from, from + n).
    function _curve(uint256 from, uint256 n) internal pure returns (uint256) {
        return n * BASE_PRICE + SLOPE * (n * from + (n * (n - 1)) / 2);
    }

    function spotPrice(uint256 playerId) public view returns (uint256) {
        return BASE_PRICE + SLOPE * players[playerId].supply;
    }

    /// @return cost curve cost, fee fee, total what the buyer pays
    function buyQuote(uint256 playerId, uint256 amount)
        public
        view
        returns (uint256 cost, uint256 fee, uint256 total)
    {
        cost = _curve(players[playerId].supply, amount);
        fee = (cost * FEE_BPS) / 10_000;
        total = cost + fee;
    }

    /// @return refund curve refund, fee fee, payout what the seller receives
    function sellQuote(uint256 playerId, uint256 amount)
        public
        view
        returns (uint256 refund, uint256 fee, uint256 payout)
    {
        uint256 supply = players[playerId].supply;
        if (amount > supply) revert InsufficientShares(supply, amount);
        refund = _curve(supply - amount, amount);
        fee = (refund * FEE_BPS) / 10_000;
        payout = refund - fee;
    }

    // ---- Trading ----------------------------------------------------------------------

    function buy(uint256 playerId, uint256 amount, uint256 maxTotal) external payable nonReentrant {
        Player storage p = players[playerId];
        if (!p.exists) revert UnknownPlayer(playerId);
        if (amount == 0) revert ZeroAmount();

        (uint256 cost, uint256 fee, uint256 total) = buyQuote(playerId, amount);
        if (total > maxTotal) revert SlippageExceeded(total, maxTotal);
        if (msg.value < total) revert InsufficientPayment(total, msg.value);

        p.supply += amount;
        p.reserve += cost;
        prizePool += fee;
        _writeBalance(playerId, msg.sender, balanceOf(playerId, msg.sender) + amount);
        _supplyHistory[playerId].push(uint48(block.number), uint208(p.supply));

        emit Trade(playerId, msg.sender, true, amount, total, fee, p.supply, spotPrice(playerId));

        uint256 change = msg.value - total;
        if (change > 0) _send(msg.sender, change);
    }

    function sell(uint256 playerId, uint256 amount, uint256 minPayout) external nonReentrant {
        Player storage p = players[playerId];
        if (!p.exists) revert UnknownPlayer(playerId);
        if (amount == 0) revert ZeroAmount();
        uint256 held = balanceOf(playerId, msg.sender);
        if (held < amount) revert InsufficientShares(held, amount);

        (uint256 refund, uint256 fee, uint256 payout) = sellQuote(playerId, amount);
        if (payout < minPayout) revert SlippageExceeded(payout, minPayout);

        p.supply -= amount;
        p.reserve -= refund;
        prizePool += fee;
        _writeBalance(playerId, msg.sender, held - amount);
        _supplyHistory[playerId].push(uint48(block.number), uint208(p.supply));

        emit Trade(playerId, msg.sender, false, amount, payout, fee, p.supply, spotPrice(playerId));

        _send(msg.sender, payout);
    }

    // ---- Match events and dividends ---------------------------------------------------

    function dividendBps(EventKind kind) public pure returns (uint256) {
        if (kind == EventKind.Goal) return 500;
        if (kind == EventKind.Assist) return 300;
        if (kind == EventKind.Save) return 100;
        if (kind == EventKind.CleanSheet) return 300;
        return 0; // cards and own goals pay nothing; the market punishes them
    }

    function postEvent(uint256 matchId, uint256 playerId, EventKind kind, uint16 minute) external onlyOracle {
        if (matchStatus[matchId] != MatchStatus.Live) revert MatchNotLive(matchId);
        if (!inMatch[matchId][playerId]) revert PlayerNotInMatch(matchId, playerId);

        uint48 snap = block.number > SNAPSHOT_DELAY ? uint48(block.number) - SNAPSHOT_DELAY : 0;
        uint208 eligible = _supplyHistory[playerId].upperLookupRecent(snap);
        uint256 dividend = (prizePool * dividendBps(kind)) / 10_000;

        if (eligible == 0 || dividend == 0) {
            dividend = 0;
        } else {
            prizePool -= dividend;
            _distributions[playerId].push(
                Distribution({snapshotBlock: snap, supplyAtSnapshot: eligible, amount: dividend})
            );
        }

        emit MatchEvent(matchId, playerId, kind, minute, dividend, snap, eligible);
    }

    function claimable(address user, uint256 playerId) public view returns (uint256 total) {
        Distribution[] storage ds = _distributions[playerId];
        Checkpoints.Trace208 storage bal = _balances[playerId][user];
        for (uint256 i = nextClaimIndex[playerId][user]; i < ds.length; i++) {
            uint256 held = bal.upperLookupRecent(ds[i].snapshotBlock);
            if (held > 0) total += (held * ds[i].amount) / ds[i].supplyAtSnapshot;
        }
    }

    function claim(uint256[] calldata ids) external nonReentrant returns (uint256 total) {
        for (uint256 i = 0; i < ids.length; i++) {
            uint256 amount = claimable(msg.sender, ids[i]);
            nextClaimIndex[ids[i]][msg.sender] = _distributions[ids[i]].length;
            if (amount > 0) {
                total += amount;
                emit Claimed(msg.sender, ids[i], amount);
            }
        }
        if (total > 0) _send(msg.sender, total);
    }

    // ---- Views ------------------------------------------------------------------------

    function balanceOf(uint256 playerId, address user) public view returns (uint256) {
        return _balances[playerId][user].latest();
    }

    function balanceAt(uint256 playerId, address user, uint48 blockNumber) external view returns (uint256) {
        return _balances[playerId][user].upperLookupRecent(blockNumber);
    }

    function distributionCount(uint256 playerId) external view returns (uint256) {
        return _distributions[playerId].length;
    }

    function distribution(uint256 playerId, uint256 index) external view returns (Distribution memory) {
        return _distributions[playerId][index];
    }

    function playerCount() external view returns (uint256) {
        return playerIds.length;
    }

    // ---- Internal ---------------------------------------------------------------------

    function _writeBalance(uint256 playerId, address user, uint256 value) internal {
        _balances[playerId][user].push(uint48(block.number), uint208(value));
    }

    function _send(address to, uint256 amount) internal {
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
