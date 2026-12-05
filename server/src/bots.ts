import { formatEther, parseEther, type Account, type Address } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import {
  abi,
  deployerAccount,
  deployment,
  HARDHAT_MNEMONIC,
  match,
  NETWORK,
  publicClient,
  walletFor,
  type MatchEventSpec,
} from "./config.js";
import { send, waitBlocksAfter, write } from "./tx.js";
import { batchRead } from "./feed.js";

// Simulation bots. They are labelled as bots in the UI. They trade a little all the time and
// pile into the scorer right after a goal, which both creates the burst we want to show on
// Monad and demonstrates that buying after the goal earns no dividend for that goal.

type Bot = { account: Account; wallet: ReturnType<typeof walletFor>; busy: boolean; holdings: Map<number, number> };

const rand = (n: number) => Math.floor(Math.random() * n);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Bots {
  private bots: Bot[] = [];
  private enabled = true;
  private noise?: NodeJS.Timeout;

  /** `isLive` lets bots trade only during a match, so an idle server does not burn MON. */
  constructor(private count: number, private isLive: () => boolean = () => true) {
    if (count <= 0) return;
    const mnemonic = NETWORK === "localhost" ? HARDHAT_MNEMONIC : process.env.BOT_MNEMONIC;
    if (!mnemonic) {
      console.warn("BOTS > 0 but BOT_MNEMONIC is not set; bots disabled.");
      this.count = 0;
      return;
    }
    for (let i = 0; i < count; i++) {
      // Local: start at index 10 so the first accounts stay free for people testing by hand.
      const account = mnemonicToAccount(mnemonic, { addressIndex: (NETWORK === "localhost" ? 10 : 0) + i });
      this.bots.push({ account, wallet: walletFor(account), busy: false, holdings: new Map() });
    }
  }

  addresses(): Address[] {
    return this.bots.map((b) => b.account.address);
  }

  setEnabled(on: boolean) {
    this.enabled = on;
  }

  async init() {
    if (!this.bots.length) return;
    const min = parseEther(process.env.BOT_FUND || (NETWORK === "localhost" ? "50" : "0.3"));
    const deployer = walletFor(deployerAccount);
    for (const b of this.bots) {
      const bal = await publicClient.getBalance({ address: b.account.address });
      if (bal < min / 2n) await waitBlocksAfter(await send(deployer, b.account.address, min));
      const held = (await batchRead(
        match.players.map((p) => ({ functionName: "balanceOf", args: [BigInt(p.id), b.account.address] })),
      )) as bigint[];
      match.players.forEach((p, i) => held[i] > 0n && b.holdings.set(p.id, Number(held[i])));
    }
    console.log(`bots: ${this.bots.length} ready (${formatEther(min)} MON each)`);
    this.noise = setInterval(() => void this.noiseTrade(), 1500);
  }

  private idle(): Bot[] {
    return this.bots.filter((b) => !b.busy);
  }

  private async trade(b: Bot, playerId: number, amount: number, isBuy: boolean) {
    if (b.busy || amount <= 0) return;
    b.busy = true;
    try {
      if (isBuy) {
        const [, , total] = (await publicClient.readContract({
          address: deployment.address,
          abi,
          functionName: "buyQuote",
          args: [BigInt(playerId), BigInt(amount)],
        })) as bigint[];
        const max = (total * 105n) / 100n; // 5% slippage room during bursts; change is refunded
        await write(b.wallet, { address: deployment.address, abi, functionName: "buy", args: [BigInt(playerId), BigInt(amount), max], value: max });
        b.holdings.set(playerId, (b.holdings.get(playerId) || 0) + amount);
      } else {
        await write(b.wallet, { address: deployment.address, abi, functionName: "sell", args: [BigInt(playerId), BigInt(amount), 0n] });
        b.holdings.set(playerId, (b.holdings.get(playerId) || 0) - amount);
      }
    } catch (e: any) {
      // A failed bot trade is not interesting for the demo; keep going.
      if (process.env.DEBUG_BOTS) console.warn(`bot trade failed: ${e?.shortMessage || e}`);
    } finally {
      b.busy = false;
    }
  }

  private async noiseTrade() {
    if (!this.enabled || !this.isLive()) return;
    const free = this.idle();
    if (!free.length) return;
    const b = free[rand(free.length)];
    const owned = [...b.holdings.entries()].filter(([, n]) => n > 0);
    if (owned.length && Math.random() < 0.35) {
      const [pid, n] = owned[rand(owned.length)];
      await this.trade(b, pid, 1 + rand(n), false);
    } else {
      await this.trade(b, match.players[rand(match.players.length)].id, 1 + rand(3), true);
    }
  }

  /** Called right after the oracle posts an event. */
  react(ev: MatchEventSpec) {
    if (!this.enabled || !this.bots.length) return;
    if (ev.kind === "Goal" || ev.kind === "Assist") {
      for (const b of this.idle()) {
        if (Math.random() < (ev.kind === "Goal" ? 0.75 : 0.35)) {
          void sleep(rand(2500)).then(() => this.trade(b, ev.player, 1 + rand(5), true));
        }
      }
    } else if (ev.kind === "RedCard") {
      for (const b of this.idle()) {
        const n = b.holdings.get(ev.player) || 0;
        if (n > 0) void sleep(rand(2000)).then(() => this.trade(b, ev.player, n, false));
      }
    }
  }
}
