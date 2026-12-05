import type { Log } from "viem";
import { abi, deployment, NETWORK, publicClient } from "./config.js";

// One poller for everyone: the server reads the market's logs once and pushes them to every
// browser over WebSocket, and answers batched reads with a single multicall. Public RPCs
// rate-limit hard (two parallel requests can already return 429), so phones must not poll.

export type WireLog = {
  address: string;
  topics: string[];
  data: string;
  blockNumber: string;
  transactionHash: string;
  logIndex: number;
};

export const toWire = (l: Log): WireLog => ({
  address: l.address,
  topics: l.topics as string[],
  data: l.data,
  blockNumber: String(l.blockNumber),
  transactionHash: l.transactionHash!,
  logIndex: l.logIndex!,
});

export class ChainFeed {
  latest = 0n;
  private recent: WireLog[] = [];

  constructor(private onLogs: (logs: WireLog[], block: bigint) => void) {}

  async start() {
    this.latest = await publicClient.getBlockNumber();
    void this.backfill(this.latest);
    void this.loop();
  }

  /** Loads older logs in the background (newest first) so holders from before a restart are known. */
  private async backfill(head: bigint) {
    const floor = BigInt(Math.max(deployment.startBlock, Number(head) - 30_000));
    let to = head;
    let loaded = 0;
    while (to > floor && this.recent.length < 4000) {
      const from = to - 99n > floor ? to - 99n : floor;
      try {
        const logs = await publicClient.getLogs({ address: deployment.address, fromBlock: from, toBlock: to });
        if (logs.length) {
          this.recent = [...logs.map(toWire), ...this.recent].slice(-4000);
          loaded += logs.length;
        }
        to = from - 1n;
      } catch {
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
    console.log(`feed: backfilled ${loaded} logs`);
  }

  /** Recent logs (up to 4000), sent to a browser when it connects. */
  backlog() {
    return this.recent;
  }

  private async loop() {
    for (;;) {
      try {
        const head = await publicClient.getBlockNumber();
        if (head > this.latest) {
          let from = this.latest + 1n;
          const out: WireLog[] = [];
          while (from <= head) {
            const to = from + 99n < head ? from + 99n : head;
            const logs = await publicClient.getLogs({ address: deployment.address, fromBlock: from, toBlock: to });
            out.push(...logs.map(toWire));
            from = to + 1n;
          }
          this.latest = head;
          // Keep a deep backlog so a screen that opens mid-match still knows who holds what.
          this.recent = [...this.recent, ...out].slice(-4000);
          this.onLogs(out, head);
        }
      } catch (e: any) {
        console.warn(`feed: ${e?.shortMessage || e}`);
        await new Promise((r) => setTimeout(r, 1000));
      }
      await new Promise((r) => setTimeout(r, 400));
    }
  }
}

type Call = { functionName: string; args?: unknown[] };

const useMulticall = NETWORK !== "localhost";

export async function batchRead(calls: Call[]): Promise<unknown[]> {
  if (calls.length > 200) throw new Error("too many calls");
  const contracts = calls.map((c) => ({ address: deployment.address, abi, functionName: c.functionName, args: c.args ?? [] }));
  if (useMulticall) {
    const res = await publicClient.multicall({ contracts: contracts as any, allowFailure: false });
    return res as unknown[];
  }
  return Promise.all(contracts.map((c) => publicClient.readContract(c as any)));
}

/** JSON with bigints as {"$n":"123"} so the browser gets exact values back. */
export const bigJson = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? { $n: x.toString() } : x));

export function parseCalls(raw: any): Call[] {
  const revive = (x: any): any =>
    Array.isArray(x) ? x.map(revive) : x && typeof x === "object" && "$n" in x ? BigInt(x.$n) : x;
  return (raw?.calls || []).map((c: any) => ({ functionName: String(c.functionName), args: revive(c.args || []) }));
}
