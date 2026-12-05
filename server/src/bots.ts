import { formatEther, parseEther, type Account, type Address } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { abi, deployerAccount, deployment, HARDHAT_MNEMONIC, NETWORK, publicClient, walletFor } from "./config.js";
import { send, waitBlocksAfter, write } from "./tx.js";

// Simulation bots, labelled as bots in the UI. They never see a market's outcome: each one picks
// a side from the model's prior plus its own noise, so the crowd looks alive without leaking
// anything. They collect their winnings now and then.

type Bot = { account: Account; wallet: ReturnType<typeof walletFor>; busy: boolean; bets: bigint[]; bias: number };

const rand = (n: number) => Math.floor(Math.random() * n);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Bots {
  private bots: Bot[] = [];
  private enabled = true;
  private claimer?: NodeJS.Timeout;

  constructor(private count: number) {
    if (count <= 0) return;
    const mnemonic = NETWORK === "localhost" ? HARDHAT_MNEMONIC : process.env.BOT_MNEMONIC;
    if (!mnemonic) {
      console.warn("BOTS > 0 but BOT_MNEMONIC is not set; bots disabled.");
      this.count = 0;
      return;
    }
    for (let i = 0; i < count; i++) {
      const account = mnemonicToAccount(mnemonic, { addressIndex: (NETWORK === "localhost" ? 10 : 0) + i });
      // Each bot has a temperament: some lean "yes", some "no".
      this.bots.push({ account, wallet: walletFor(account), busy: false, bets: [], bias: (Math.random() - 0.5) * 0.4 });
    }
  }

  addresses(): Address[] {
    return this.bots.map((b) => b.account.address);
  }

  setEnabled(on: boolean) {
    this.enabled = on;
  }

  isEnabled() {
    return this.enabled;
  }

  async init() {
    if (!this.bots.length) return;
    const min = parseEther(process.env.BOT_FUND || (NETWORK === "localhost" ? "50" : "0.3"));
    const deployer = walletFor(deployerAccount);
    for (const b of this.bots) {
      const bal = await publicClient.getBalance({ address: b.account.address });
      if (bal < min / 2n) await waitBlocksAfter(await send(deployer, b.account.address, min));
    }
    console.log(`bots: ${this.bots.length} ready (${formatEther(min)} MON each)`);
    this.claimer = setInterval(() => void this.claimAll(), 6000);
  }

  /** A market just opened: some bots bet at random moments inside its betting window. */
  onOpen(id: bigint, prior: number, windowMs: number) {
    if (!this.enabled || !this.bots.length) return;
    const crowd = this.bots.filter(() => Math.random() < 0.55);
    for (const b of crowd) {
      const at = 400 + Math.random() * Math.max(500, windowMs - 1800);
      void sleep(at).then(() => this.bet(b, id, prior));
    }
  }

  private async bet(b: Bot, id: bigint, prior: number) {
    if (!this.enabled || b.busy) return;
    b.busy = true;
    try {
      const p = Math.min(0.92, Math.max(0.08, prior + b.bias + (Math.random() - 0.5) * 0.3));
      const yes = Math.random() < p;
      const amount = parseEther((0.005 + rand(9) * 0.005).toFixed(3)); // 0.005 - 0.045 MON
      await write(b.wallet, { address: deployment.address, abi, functionName: "bet", args: [id, yes], value: amount });
      b.bets.push(id);
    } catch (e: any) {
      if (process.env.DEBUG_BOTS) console.warn(`bot bet failed: ${e?.shortMessage || e}`);
    } finally {
      b.busy = false;
    }
  }

  private async claimAll() {
    for (const b of this.bots) {
      if (b.busy || !b.bets.length) continue;
      const ids = b.bets.splice(0, 30);
      try {
        const owed = (await Promise.all(
          ids.map((id) => publicClient.readContract({ address: deployment.address, abi, functionName: "payout", args: [id, b.account.address] })),
        )) as bigint[];
        // Keep markets that are not settled yet; claim the ones that pay.
        const states = (await Promise.all(ids.map((id) => publicClient.readContract({ address: deployment.address, abi, functionName: "markets", args: [id] })))) as any[];
        const unsettled = ids.filter((_, i) => states[i][0] === 1 || states[i][0] === 2);
        b.bets.push(...unsettled);
        const pay = ids.filter((_, i) => owed[i] > 0n);
        if (pay.length) {
          b.busy = true;
          await write(b.wallet, { address: deployment.address, abi, functionName: "claim", args: [pay] });
        }
      } catch (e: any) {
        b.bets.push(...ids);
        if (process.env.DEBUG_BOTS) console.warn(`bot claim failed: ${e?.shortMessage || e}`);
      } finally {
        b.busy = false;
      }
    }
  }
}
