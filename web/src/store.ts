import { useSyncExternalStore } from "react";
import { parseEventLogs, type Address, type Log } from "viem";
import { api, monBalance, SERVER, writeTimed, type Chainctx } from "./chain";
import { liveClock, type Track } from "./pitch";

export const FEE_BPS = 200n;

/** A market as the server shows it (no outcome until it resolves). */
export type Market = {
  id: number;
  chainId: string;
  kind: "attack" | "corner" | "freekick" | "penalty" | "shootout" | "window";
  question: string;
  analysis: string;
  prior: number;
  team: "home" | "away";
  player: number | null;
  minute: number | null;
  xg?: number;
  open: number;
  lock: number;
  resolve: number;
  phase: "open" | "locked" | "resolved" | "void";
  ms?: number;
  outcome?: boolean;
};

export type AiLine = { t: number; clock: number; kind: "detect" | "lock" | "result" | "event" | "info"; text: string; market?: number };
export type MatchEvent = { minute: number; at: number; kind: string; player: number; playerName: string; team: "home" | "away" };

export type ServerState = {
  round: number;
  status: "pre" | "live" | "paused" | "ended";
  clock: number;
  speed: number;
  autoSkip: boolean;
  skipSeq: number;
  score: { home: number; away: number };
  pens: { home: number; away: number };
  display: number;
  shootout: boolean;
  markets: Market[];
  nextIn: number | null;
  ai: AiLine[];
  events: MatchEvent[];
  bots: boolean;
  network: string;
};

/** On-chain pool of one market, rebuilt from its logs. */
export type Pool = { yes: bigint; no: bigint; bettors: Set<string>; state: "open" | "locked" | "resolved" | "void"; outcome?: boolean };
export type Stake = { yes: bigint; no: bigint };
export type Bet = { key: string; t: number; id: string; user: Address; yes: boolean; amount: bigint; bot: boolean; mine: boolean };
export type Standing = { address: string; staked: bigint; returned: bigint; pnl: bigint; wins: number; bets: number; bot: boolean; mine: boolean };

type State = {
  server?: ServerState;
  connected: boolean;
  pools: Record<string, Pool>;
  /** stakes[marketId][address] */
  stakes: Record<string, Record<string, Stake>>;
  bets: Bet[];
  claimed: Set<string>;
  pending: Record<string, { yes: boolean; amount: bigint }>;
  monBalance?: bigint;
  block: number;
  clockBase: { clock: number; at: number; speed: number; rate?: number; live: boolean };
};

/** Exactly what the contract pays `stake` on the winning side (TribunPredict.payout). */
export function payoutOf(pool: Pick<Pool, "yes" | "no">, side: boolean, stake: bigint) {
  const total = pool.yes + pool.no;
  const win = side ? pool.yes : pool.no;
  if (stake === 0n || win === 0n) return 0n;
  return (stake * (total - (total * FEE_BPS) / 10_000n)) / win;
}

/** What a new bet of `amount` on `side` would pay if it wins (the pool after the bet). */
export function potential(pool: Pick<Pool, "yes" | "no">, side: boolean, amount: bigint) {
  const after = { yes: pool.yes + (side ? amount : 0n), no: pool.no + (side ? 0n : amount) };
  return payoutOf(after, side, amount);
}

/** Price of "yes" in cents (the pool's implied probability). */
export function yesCents(pool: Pick<Pool, "yes" | "no"> | undefined, prior: number) {
  if (!pool || pool.yes + pool.no === 0n) return Math.round(prior * 100);
  return Math.min(99, Math.max(1, Math.round((Number(pool.yes) / Number(pool.yes + pool.no)) * 100)));
}

const BETS = 400;

export class Store {
  state: State = {
    connected: false,
    pools: {},
    stakes: {},
    bets: [],
    claimed: new Set(),
    pending: {},
    block: 0,
    clockBase: { clock: 0, at: 0, speed: 1, live: false },
  };
  private listeners = new Set<() => void>();
  private seen = new Set<string>();
  private bots: Set<string>;
  readonly me: string;
  track: Track | null = null;

  constructor(public ctx: Chainctx) {
    this.bots = new Set(ctx.config.bots.map((a) => a.toLowerCase()));
    this.me = ctx.account.address.toLowerCase();
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = () => this.state;
  private set(patch: Partial<State>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  isBot(a: string) {
    return this.bots.has(a.toLowerCase());
  }

  async start() {
    if (this.ctx.config.hasTrack) {
      this.track = await fetch(api("/track"))
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
    }
    this.connectWs();
    await this.refreshWallet();
    setInterval(() => void this.refreshWallet(), 5000);
    setInterval(() => void this.autoClaim(), 2500);
  }

  private connectWs() {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(SERVER ? `${SERVER.replace(/^http/, "ws")}/ws` : `${proto}://${location.host}/ws`);
    ws.onopen = () => this.set({ connected: true });
    ws.onclose = () => {
      this.set({ connected: false });
      setTimeout(() => this.connectWs(), 1000);
    };
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.type === "state") {
        const st = msg.state as ServerState;
        this.set({ server: st, clockBase: this.syncClock(st) });
      }
      if (msg.type === "logs") {
        const logs = msg.logs.map((l: any) => ({ ...l, blockNumber: BigInt(l.blockNumber) }));
        this.ingest(logs, Number(msg.block));
        this.set({ block: Number(msg.block) });
      }
    };
  }

  /** The match clock runs locally and is only nudged toward the server's, so network jitter
   *  never makes it jump. It snaps on a skip, pause, speed change or a large drift. */
  private syncClock(st: ServerState): State["clockBase"] {
    const now = performance.now();
    const old = this.state.clockBase;
    const live = st.status === "live";
    const prev = this.state.server;
    if (!old.at || !live || !old.live || old.speed !== st.speed || prev?.skipSeq !== st.skipSeq)
      return { clock: st.clock, at: now, speed: st.speed, live };
    const predicted = liveClock(old, now);
    const err = st.clock - predicted;
    if (Math.abs(err) > 3 * st.speed) return { clock: st.clock, at: now, speed: st.speed, live };
    const rate = Math.min(1.15 * st.speed, Math.max(0.85 * st.speed, st.speed + err / 2));
    return { clock: predicted, at: now, speed: st.speed, rate, live };
  }

  /** Current replay time (timeline seconds). */
  now() {
    return liveClock(this.state.clockBase, performance.now());
  }

  async refreshWallet() {
    try {
      this.set({ monBalance: await monBalance(this.ctx.account.address) });
    } catch {
      /* next round */
    }
  }

  /** Applies contract logs once each (the poller and our own receipts may both deliver them). */
  ingest(logs: Log[], head?: number) {
    const parsed = parseEventLogs({ abi: this.ctx.config.abi, logs }) as any[];
    const fresh = parsed.filter((l) => {
      const k = `${l.transactionHash}:${l.logIndex}`;
      if (this.seen.has(k)) return false;
      this.seen.add(k);
      return true;
    });
    if (!fresh.length) return;
    const pools = { ...this.state.pools };
    const stakes = { ...this.state.stakes };
    const claimed = new Set(this.state.claimed);
    const pending = { ...this.state.pending };
    let bets = this.state.bets;
    const now = Date.now();
    const at = (block: bigint) => (head ? now - Math.max(0, head - Number(block)) * 400 : now);

    for (const l of fresh) {
      const id = l.args.id !== undefined ? String(l.args.id) : "";
      const pool = id ? (pools[id] ??= { yes: 0n, no: 0n, bettors: new Set(), state: "open" }) : undefined;
      if (l.eventName === "MarketOpened" && pool) {
        pools[id] = { ...pool, yes: pool.yes > l.args.yesPool ? pool.yes : l.args.yesPool, no: pool.no > l.args.noPool ? pool.no : l.args.noPool };
      } else if (l.eventName === "BetPlaced" && pool) {
        const user = (l.args.user as string).toLowerCase();
        const bettors = new Set(pool.bettors).add(user);
        // Pools only grow: an older log never shrinks what a newer one said.
        pools[id] = { ...pool, bettors, yes: pool.yes > l.args.yesPool ? pool.yes : l.args.yesPool, no: pool.no > l.args.noPool ? pool.no : l.args.noPool };
        const m = { ...(stakes[id] || {}) };
        const s = m[user] || { yes: 0n, no: 0n };
        m[user] = l.args.yes ? { ...s, yes: s.yes + l.args.amount } : { ...s, no: s.no + l.args.amount };
        stakes[id] = m;
        const mine = user === this.me;
        if (mine) delete pending[id];
        bets = [
          { key: `${l.transactionHash}:${l.logIndex}`, t: at(l.blockNumber), id, user: l.args.user, yes: l.args.yes, amount: l.args.amount, bot: this.bots.has(user), mine },
          ...bets,
        ].slice(0, BETS);
      } else if (l.eventName === "MarketLocked" && pool) {
        if (pool.state === "open") pools[id] = { ...pool, state: "locked" };
      } else if (l.eventName === "MarketResolved" && pool) {
        pools[id] = { ...pool, state: "resolved", outcome: l.args.outcome, yes: l.args.yesPool, no: l.args.noPool };
      } else if (l.eventName === "MarketVoided" && pool) {
        pools[id] = { ...pool, state: "void" };
      } else if (l.eventName === "Claimed" && (l.args.user as string).toLowerCase() === this.me) {
        // Which markets were paid is not in the log: refresh what we still think is owed.
        for (const k of Object.keys(this.owedNow(pools, stakes, claimed))) claimed.add(k);
      }
    }
    this.set({ pools, stakes, bets, claimed, pending });
  }

  /** Markets that owe `address` money right now (resolved wins and voids), by id. */
  private owedNow(pools = this.state.pools, stakes = this.state.stakes, claimed = this.state.claimed, address = this.me) {
    const out: Record<string, bigint> = {};
    for (const [id, pool] of Object.entries(pools)) {
      if (claimed.has(id) && address === this.me) continue;
      const s = stakes[id]?.[address];
      if (!s) continue;
      const v = pool.state === "void" ? s.yes + s.no : pool.state === "resolved" ? payoutOf(pool, pool.outcome!, pool.outcome ? s.yes : s.no) : 0n;
      if (v > 0n) out[id] = v;
    }
    return out;
  }

  owed() {
    return this.owedNow();
  }

  private claiming = false;
  /** Winnings land in the wallet on their own: one claim for everything owed. */
  private async autoClaim() {
    if (this.claiming) return;
    const ids = Object.keys(this.owedNow());
    if (!ids.length || (this.state.monBalance ?? 0n) === 0n) return;
    this.claiming = true;
    try {
      const r = await writeTimed(this.ctx, "claim", [ids.map(BigInt)]);
      this.ingest(r.receipt.logs as Log[]);
      const claimed = new Set(this.state.claimed);
      ids.forEach((id) => claimed.add(id));
      this.set({ claimed });
      void this.refreshWallet();
    } catch {
      /* retry on the next round */
    } finally {
      this.claiming = false;
    }
  }

  async bet(m: Market, yes: boolean, amount: bigint) {
    this.set({ pending: { ...this.state.pending, [m.chainId]: { yes, amount } } });
    try {
      const r = await writeTimed(this.ctx, "bet", [BigInt(m.chainId), yes], amount);
      this.ingest(r.receipt.logs as Log[]);
      void this.refreshWallet();
      return r;
    } finally {
      const pending = { ...this.state.pending };
      delete pending[m.chainId];
      this.set({ pending });
    }
  }

  /** Everyone's result so far, from the logs: what they put in and what came back. */
  standings(): Standing[] {
    const by = new Map<string, Standing>();
    // Market ids are round << 32 | number: the leaderboard covers the round being played.
    const round = this.state.server?.round;
    for (const [id, users] of Object.entries(this.state.stakes)) {
      if (round !== undefined && BigInt(id) >> 32n !== BigInt(round)) continue;
      const pool = this.state.pools[id];
      if (!pool || (pool.state !== "resolved" && pool.state !== "void")) continue;
      for (const [a, s] of Object.entries(users)) {
        const row = by.get(a) || { address: a, staked: 0n, returned: 0n, pnl: 0n, wins: 0, bets: 0, bot: this.bots.has(a), mine: a === this.me };
        const back = pool.state === "void" ? s.yes + s.no : payoutOf(pool, pool.outcome!, pool.outcome ? s.yes : s.no);
        row.staked += s.yes + s.no;
        row.returned += back;
        row.pnl = row.returned - row.staked;
        row.bets++;
        if (pool.state === "resolved" && back > s.yes + s.no) row.wins++;
        by.set(a, row);
      }
    }
    return [...by.values()].sort((x, y) => (y.pnl > x.pnl ? 1 : y.pnl < x.pnl ? -1 : 0));
  }
}

export function useStore<T>(store: Store, select: (s: State) => T): T {
  return select(useSyncExternalStore(store.subscribe, store.getSnapshot));
}
