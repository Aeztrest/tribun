import hre from "hardhat";
import { expect } from "chai";
import { parseEther, getAddress } from "viem";

const GOAL = 0;
const ASSIST = 1;
const RED = 5;
const LIVE = 2;
const ENDED = 3;

async function expectRevert(p: Promise<unknown>, reason: string) {
  try {
    await p;
  } catch (e: any) {
    expect(String(e.message)).to.include(reason);
    return;
  }
  expect.fail(`expected revert: ${reason}`);
}

async function setup() {
  const [owner, oracle, alice, bob, carol] = await hre.viem.getWalletClients();
  const market = await hre.viem.deployContract("TribunMarket", [oracle.account.address]);
  const publicClient = await hre.viem.getPublicClient();
  const testClient = await hre.viem.getTestClient();

  await market.write.registerPlayers([
    [1n, 2n, 3n],
    ["Forvet", "Orta saha", "Kaleci"],
    ["Kırmızı", "Kırmızı", "Mavi"],
    ["FW", "MF", "GK"],
  ]);
  await market.write.createMatch([100n, [1n, 2n, 3n]]);
  await market.write.fundPool({ value: parseEther("10") });

  const asOracle = await hre.viem.getContractAt("TribunMarket", market.address, { client: { wallet: oracle } });
  const as = async (w: typeof alice) =>
    hre.viem.getContractAt("TribunMarket", market.address, { client: { wallet: w } });

  return { owner, oracle, alice, bob, carol, market, asOracle, as, publicClient, testClient };
}

async function buy(m: any, playerId: bigint, amount: bigint) {
  const [, , total] = await m.read.buyQuote([playerId, amount]);
  await m.write.buy([playerId, amount, total], { value: total });
  return total as bigint;
}

describe("TribunMarket", () => {
  it("prices along the linear curve and charges a 3% fee into the pool", async () => {
    const { market, alice, as } = await setup();
    const m = await as(alice);
    const [cost, fee, total] = await market.read.buyQuote([1n, 10n]);
    // 10 * 0.01 + 0.0005 * (0 + 45) = 0.1225 MON
    expect(cost).to.equal(parseEther("0.1225"));
    expect(fee).to.equal((cost * 300n) / 10000n);
    expect(total).to.equal(cost + fee);

    const poolBefore = await market.read.prizePool();
    await buy(m, 1n, 10n);
    expect(await market.read.balanceOf([1n, alice.account.address])).to.equal(10n);
    expect(await market.read.prizePool()).to.equal(poolBefore + fee);
    expect(await market.read.spotPrice([1n])).to.equal(parseEther("0.015"));
  });

  it("a buy then immediate sell loses only the fees, and the reserve stays exact", async () => {
    const { market, alice, bob, as } = await setup();
    const a = await as(alice);
    const b = await as(bob);
    await buy(a, 1n, 7n);
    await buy(b, 1n, 13n);
    await buy(a, 1n, 5n);

    const [, s, reserve1] = await market.read.players([1n]);
    // reserve must equal the curve integral from 0 to supply
    const expected = s * parseEther("0.01") + parseEther("0.0005") * ((s * (s - 1n)) / 2n);
    expect(reserve1).to.equal(expected);

    const [refund, fee, payout] = await market.read.sellQuote([1n, 12n]);
    expect(payout).to.equal(refund - fee);
    await a.write.sell([1n, 12n, payout]);
    expect(await market.read.balanceOf([1n, alice.account.address])).to.equal(0n);

    await b.write.sell([1n, 13n, 0n]);
    const [, supply2, reserve2] = await market.read.players([1n]);
    expect(supply2).to.equal(0n);
    expect(reserve2).to.equal(0n);
  });

  it("keeps reserve == curve integral through 60 random trades (fuzz)", async () => {
    const { market, alice, bob, carol, as } = await setup();
    const traders = [await as(alice), await as(bob), await as(carol)];
    const addrs = [alice, bob, carol].map((w) => w.account.address);
    let seed = 42;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
    for (let i = 0; i < 60; i++) {
      const t = rnd(3);
      const held = await market.read.balanceOf([1n, addrs[t]]);
      if (held > 0n && rnd(2) === 0) {
        await traders[t].write.sell([1n, BigInt(1 + rnd(Number(held))), 0n]);
      } else {
        await buy(traders[t], 1n, BigInt(1 + rnd(20)));
      }
      const [, s, reserve] = await market.read.players([1n]);
      const integral = s === 0n ? 0n : s * parseEther("0.01") + parseEther("0.0005") * ((s * (s - 1n)) / 2n);
      expect(reserve).to.equal(integral);
    }
  });

  it("enforces slippage limits", async () => {
    const { alice, as } = await setup();
    const a = await as(alice);
    const [, , total] = await a.read.buyQuote([1n, 5n]);
    await expectRevert(a.write.buy([1n, 5n, total - 1n], { value: total }), "SlippageExceeded");
    await buy(a, 1n, 5n);
    const [, , payout] = await a.read.sellQuote([1n, 5n]);
    await expectRevert(a.write.sell([1n, 5n, payout + 1n]), "SlippageExceeded");
  });

  it("pays a goal dividend only to holders from 25+ blocks before the event", async () => {
    const { market, asOracle, alice, bob, as, testClient } = await setup();
    const a = await as(alice);
    const b = await as(bob);

    await buy(a, 1n, 10n); // early holder
    await testClient.mine({ blocks: 40 });
    await asOracle.write.setMatchStatus([100n, LIVE]);
    await buy(b, 1n, 10n); // "saw the goal on TV" — bought just before the oracle posts

    const pool = await market.read.prizePool();
    await asOracle.write.postEvent([100n, 1n, GOAL, 23]);

    const dividend = (pool * 500n) / 10000n;
    expect(await market.read.prizePool()).to.equal(pool - dividend);
    expect(await market.read.claimable([alice.account.address, 1n])).to.equal(dividend);
    expect(await market.read.claimable([bob.account.address, 1n])).to.equal(0n);
  });

  it("splits dividends pro rata and claims across several events", async () => {
    const { market, asOracle, alice, bob, as, testClient, publicClient } = await setup();
    const a = await as(alice);
    const b = await as(bob);

    await buy(a, 1n, 30n);
    await buy(b, 1n, 10n);
    await buy(b, 2n, 5n);
    await testClient.mine({ blocks: 30 });
    await asOracle.write.setMatchStatus([100n, LIVE]);

    const pool0 = await market.read.prizePool();
    await asOracle.write.postEvent([100n, 1n, GOAL, 12]);
    const d1 = (pool0 * 500n) / 10000n;
    const pool1 = pool0 - d1;
    await asOracle.write.postEvent([100n, 2n, ASSIST, 12]);
    const d2 = (pool1 * 300n) / 10000n;

    expect(await market.read.claimable([alice.account.address, 1n])).to.equal((30n * d1) / 40n);
    expect(await market.read.claimable([bob.account.address, 1n])).to.equal((10n * d1) / 40n);
    expect(await market.read.claimable([bob.account.address, 2n])).to.equal(d2);

    const before = await publicClient.getBalance({ address: bob.account.address });
    const hash = await b.write.claim([[1n, 2n]]);
    const receipt = await publicClient.getTransactionReceipt({ hash });
    const gas = receipt.gasUsed * receipt.effectiveGasPrice;
    const after = await publicClient.getBalance({ address: bob.account.address });
    expect(after - before + gas).to.equal((10n * d1) / 40n + d2);

    // claimed once only
    expect(await market.read.claimable([bob.account.address, 1n])).to.equal(0n);
    expect(await market.read.claimable([bob.account.address, 2n])).to.equal(0n);
  });

  it("selling after the snapshot keeps the dividend already earned", async () => {
    const { market, asOracle, alice, as, testClient } = await setup();
    const a = await as(alice);
    await buy(a, 1n, 10n);
    await testClient.mine({ blocks: 30 });
    await asOracle.write.setMatchStatus([100n, LIVE]);
    await asOracle.write.postEvent([100n, 1n, GOAL, 5]);
    const owed = await market.read.claimable([alice.account.address, 1n]);
    expect(owed > 0n).to.equal(true);
    await a.write.sell([1n, 10n, 0n]);
    expect(await market.read.claimable([alice.account.address, 1n])).to.equal(owed);
  });

  it("cards pay nothing and events with no eligible holders keep the pool", async () => {
    const { market, asOracle, alice, as, testClient } = await setup();
    await testClient.mine({ blocks: 30 });
    await asOracle.write.setMatchStatus([100n, LIVE]);
    const pool = await market.read.prizePool();
    await asOracle.write.postEvent([100n, 3n, GOAL, 1]); // nobody holds player 3
    expect(await market.read.prizePool()).to.equal(pool);

    const a = await as(alice);
    await buy(a, 1n, 3n);
    await testClient.mine({ blocks: 30 });
    const pool2 = await market.read.prizePool();
    await asOracle.write.postEvent([100n, 1n, RED, 60]);
    expect(await market.read.prizePool()).to.equal(pool2);
    expect(await market.read.distributionCount([1n])).to.equal(0n);
  });

  it("only the oracle posts events, only while the match is live", async () => {
    const { market, asOracle, alice, as } = await setup();
    const a = await as(alice);
    await expectRevert(a.write.postEvent([100n, 1n, GOAL, 1]), "NotOracle");
    await expectRevert(asOracle.write.postEvent([100n, 1n, GOAL, 1]), "MatchNotLive");
    await asOracle.write.setMatchStatus([100n, LIVE]);
    await expectRevert(asOracle.write.postEvent([100n, 99n, GOAL, 1]), "PlayerNotInMatch");
    await asOracle.write.setMatchStatus([100n, ENDED]);
    await expectRevert(asOracle.write.postEvent([100n, 1n, GOAL, 1]), "MatchNotLive");
    expect(getAddress(await market.read.oracle())).to.equal(getAddress((await hre.viem.getWalletClients())[1].account.address));
  });
});
