import hre from "hardhat";
import { expect } from "chai";
import { encodeFunctionData, parseEther, toFunctionSelector } from "viem";

async function expectRevert(p: Promise<unknown>, reason: string) {
  try {
    await p;
  } catch (e: any) {
    expect(String(e.message)).to.include(reason);
    return;
  }
  expect.fail(`expected revert: ${reason}`);
}

const E = (x: string) => parseEther(x);

/** Raw eth_call: the revert selector, independent of how the client decodes errors. */
async function revertSelector(to: `0x${string}`, from: `0x${string}`, abi: any, functionName: string, args: unknown[]) {
  const data = encodeFunctionData({ abi, functionName, args } as any);
  try {
    await hre.network.provider.request({ method: "eth_call", params: [{ from, to, data }, "latest"] });
    return "none";
  } catch (e: any) {
    const m = String(e.data?.data ?? e.data ?? e.message).match(/0x[0-9a-f]{8}/);
    return m ? m[0] : "unknown";
  }
}

async function setup() {
  const [owner, oracle, alice, bob, carol] = await hre.viem.getWalletClients();
  const c = await hre.viem.deployContract("TribunPredict", [oracle.account.address]);
  const publicClient = await hre.viem.getPublicClient();
  const testClient = await hre.viem.getTestClient();
  await c.write.fundHouse({ value: E("10") });
  const as = (w: typeof alice) => hre.viem.getContractAt("TribunPredict", c.address, { client: { wallet: w } });
  const asOracle = await as(oracle);
  const balance = (a: { account: { address: `0x${string}` } }) => publicClient.getBalance({ address: a.account.address });
  return { owner, oracle, alice, bob, carol, c, as, asOracle, publicClient, testClient, balance };
}

describe("TribunPredict", () => {
  it("opens with the house seed split by the prior", async () => {
    const { c, asOracle } = await setup();
    await asOracle.write.open([1n, 30n, 3000]);
    const m = await c.read.markets([1n]);
    expect(m[0]).to.equal(1); // Open
    expect(m[3]).to.equal(E("0.015")); // yes = 30% of 0.05
    expect(m[4]).to.equal(E("0.035"));
    expect(await c.read.house()).to.equal(E("9.95"));
  });

  it("pays winners the pool minus 2%, pro rata, and keeps the house whole", async () => {
    const { c, as, asOracle, alice, bob, carol, publicClient } = await setup();
    await asOracle.write.open([7n, 60n, 5000]); // seeds 0.025 / 0.025
    await (await as(alice)).write.bet([7n, true], { value: E("0.3") });
    await (await as(bob)).write.bet([7n, true], { value: E("0.1") });
    await (await as(carol)).write.bet([7n, false], { value: E("0.5") });
    await asOracle.write.lock([7n]);
    await asOracle.write.resolve([7n, true]);

    const total = E("0.95"); // 0.425 yes + 0.525 no
    const net = total - (total * 200n) / 10_000n;
    const win = E("0.425");
    expect(await c.read.payout([7n, alice.account.address])).to.equal((E("0.3") * net) / win);
    expect(await c.read.payout([7n, bob.account.address])).to.equal((E("0.1") * net) / win);
    expect(await c.read.payout([7n, carol.account.address])).to.equal(0n);

    for (const w of [alice, bob]) await (await as(w)).write.claim([[7n]]);
    // Contract still holds exactly the house balance (plus rounding dust).
    const held = await publicClient.getBalance({ address: c.address });
    const house = await c.read.house();
    expect(held >= house).to.equal(true);
    expect(held - house < 10n).to.equal(true);
  });

  it("refuses bets after lock and after the lock time", async () => {
    const { as, asOracle, alice, testClient } = await setup();
    await asOracle.write.open([1n, 60n, 5000]);
    await asOracle.write.lock([1n]);
    await expectRevert((await as(alice)).write.bet([1n, true], { value: E("0.1") }), "Closed");

    await asOracle.write.open([2n, 5n, 5000]);
    await testClient.increaseTime({ seconds: 10 });
    await testClient.mine({ blocks: 1 });
    await expectRevert((await as(alice)).write.bet([2n, false], { value: E("0.1") }), "Closed");
  });

  it("voids when nobody holds the winning side and refunds everyone", async () => {
    const { c, as, asOracle, owner, alice } = await setup();
    await c.write.setLimits([0n, E("1")]); // no seed: a one-sided market is possible
    await asOracle.write.open([3n, 60n, 5000]);
    await (await as(alice)).write.bet([3n, false], { value: E("0.2") });
    await asOracle.write.resolve([3n, true]);
    expect((await c.read.markets([3n]))[0]).to.equal(4); // Void
    expect(await c.read.payout([3n, alice.account.address])).to.equal(E("0.2"));
    await (await as(alice)).write.claim([[3n]]);
    expect(await c.read.payout([3n, alice.account.address])).to.equal(0n);
    void owner;
  });

  it("pays only once", async () => {
    const { c, as, asOracle, alice } = await setup();
    await asOracle.write.open([4n, 60n, 5000]);
    await (await as(alice)).write.bet([4n, true], { value: E("0.1") });
    await asOracle.write.resolve([4n, true]);
    const p = await c.read.payout([4n, alice.account.address]);
    expect(p > 0n).to.equal(true);
    await (await as(alice)).write.claim([[4n, 4n]]);
    expect(await c.read.payout([4n, alice.account.address])).to.equal(0n);
  });

  it("only the oracle runs markets; bets are capped", async () => {
    const { c, as, asOracle, alice } = await setup();
    const notOracle = toFunctionSelector("NotOracle()");
    const from = alice.account.address;
    expect(await revertSelector(c.address, from, c.abi, "open", [9n, 30n, 5000])).to.equal(notOracle);
    await asOracle.write.open([9n, 30n, 5000]);
    await expectRevert(asOracle.write.open([9n, 30n, 5000]), "BadState");
    expect(await revertSelector(c.address, from, c.abi, "lock", [9n])).to.equal(notOracle);
    expect(await revertSelector(c.address, from, c.abi, "resolve", [9n, true])).to.equal(notOracle);
    expect(await revertSelector(c.address, from, c.abi, "voidMarket", [9n])).to.equal(notOracle);
    await expectRevert((await as(alice)).write.bet([9n, true], { value: E("1.01") }), "BadAmount");
  });

  it("voiding an open market returns the seed to the house", async () => {
    const { c, asOracle } = await setup();
    await asOracle.write.open([5n, 30n, 2000]);
    await asOracle.write.voidMarket([5n]);
    expect(await c.read.house()).to.equal(E("10"));
  });
});
