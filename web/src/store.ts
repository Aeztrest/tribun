import { useSyncExternalStore } from "react";
import { parseEventLogs, type Address, type Hex, type Log } from "viem";
import { api, monBalance, read, SERVER, type Chainctx, EVENT_KINDS } from "./chain";
import { liveClock, type Track } from "./pitch";

export const BASE_PRICE = 10n ** 16n; // 0.01 MON
export const SLOPE = 5n * 10n ** 14n; // 0.0005 MON
export const FEE_BPS = 300n;

export type ServerState = {
  matchId: number;
  clock: number;
  status: "pre" | "live" | "paused" | "ended";
  minute: number;
  second: number;
  speed: number;
  score: { home: number; away: number };
  feed: FeedItem[];
  nextEventMinute: number | null;
  network: string;
  director?: boolean;
  slowmo?: boolean;
  cruise?: number;
};

export type FeedItem = {
  minute: number;
  at?: number;
  kind: string;
  player: number;
  team: "home" | "away";
  playerName: string;
  txHash?: Hex;
  ms?: number;
  sync?: boolean;
  dividend?: string;
  snapshotBlock?: number;
  error?: string;
};

export type Trade = {
  key: string;
  t: number;
  playerId: number;
  trader: Address;
  isBuy: boolean;
  amount: number;
  value: bigint;
  bot: boolean;
  mine: boolean;
  block: number;
};

export type ChainEvent = {
  key: string;
  t: number;
  matchId: number;
  playerId: number;
  kind: string;
  minute: number;
  dividend: bigint;
  snapshotBlock: number;
  eligibleSupply: bigint;
  txHash: Hex;
  myShare?: bigint; // what this wallet earned from it
  myHeldNow?: bigint;
  earners?: { address: string; share: bigint; bot: boolean; mine: boolean }[];
};

export type PlayerState = { supply: bigint; price: bigint; openPrice: bigint; history: { t: number; price: bigint }[] };

export type Moment = { feed: FeedItem; chain?: ChainEvent; shownAt: number };

type State = {
  ready: boolean;
  server?: ServerState;
  connected: boolean;
  players: Record<number, PlayerState>;
  balances: Record<number, bigint>;
  claimable: Record<number, bigint>;
  monBalance?: bigint;
  pool?: bigint;
  block: number;
  trades: Trade[];
  chainEvents: ChainEvent[];
  moment?: Moment;
  /** Server clock at the moment we received it, so screens can run the match clock smoothly. */
  clockBase: { clock: number; at: number; speed: number; rate?: number; live: boolean };
};

const HISTORY = 240;
const TRADES = 600;

export class Store {
  state: State = {
    ready: false,
    connected: false,
    players: {},
    balances: {},
    claimable: {},
    block: 0,
    trades: [],
    chainEvents: [],
    clockBase: { clock: 0, at: 0, speed: 30, live: false },
  };
  private listeners = new Set<() => void>();
  private seen = new Set<string>();
  private bots: Set<string>;
  private me: string;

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

  /** Real ball and player positions for this replay, if the server has them. */
  track: Track | null = null;

  async start() {
    const { ctx } = this;
    if (ctx.config.hasTrack) {
      this.track = await fetch(api("/track"))
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
    }
    const ids = ctx.config.match.players.map((p) => p.id);
    const players: Record<number, PlayerState> = {};
    const balances: Record<number, bigint> = {};
    const claimable: Record<number, bigint> = {};
    await Promise.all(
      ids.map(async (id) => {
        const [, supply] = await read<[boolean, bigint, bigint]>(ctx, "players", [BigInt(id)]);
        const price = BASE_PRICE + SLOPE * supply;
        players[id] = { supply, price, openPrice: price, history: [{ t: Date.now(), price }] };
        balances[id] = await read<bigint>(ctx, "balanceOf", [BigInt(id), ctx.account.address]);
        claimable[id] = await read<bigint>(ctx, "claimable", [ctx.account.address, BigInt(id)]);
      }),
    );
    this.set({ ready: true, players, balances, claimable });
    // Only now start taking logs, so the backlog lands on top of the loaded players.
    this.connectWs();
    await this.refreshWallet();
    setInterval(() => void this.refreshWallet(), 5000);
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
        void this.ingest(logs, Number(msg.block)).then(() => this.set({ block: Number(msg.block) }));
      }
      if (msg.type === "event" && ["Goal", "RedCard", "OwnGoal"].includes(msg.item.kind)) {
        this.set({ moment: { feed: msg.item, shownAt: Date.now() } });
      }
      if (msg.type === "event-confirmed" && this.state.moment && sameEvent(this.state.moment.feed, msg.item)) {
        this.set({ moment: { ...this.state.moment, feed: msg.item } });
      }
    };
  }

  /** The match clock runs locally and is only nudged toward the server's, so network jitter
   *  never makes it jump. It snaps on a skip, pause, speed change or a large drift. */
  private syncClock(st: ServerState): State["clockBase"] {
    const now = performance.now();
    const old = this.state.clockBase;
    const live = st.status === "live";
    if (!old.at || !live || !old.live || old.speed !== st.speed) return { clock: st.clock, at: now, speed: st.speed, live };
    const predicted = liveClock(old, now);
    const err = st.clock - predicted;
    if (Math.abs(err) > 3 * st.speed) return { clock: st.clock, at: now, speed: st.speed, live };
    // Never step back: run up to 15% faster or slower until the next update closes the gap.
    const rate = Math.min(1.15 * st.speed, Math.max(0.85 * st.speed, st.speed + err / 2));
    return { clock: predicted, at: now, speed: st.speed, rate, live };
  }

  dismissMoment() {
    this.set({ moment: undefined });
  }

  async refreshWallet() {
    const { ctx } = this;
    const [mon, pool] = await Promise.all([monBalance(ctx.account.address), read<bigint>(ctx, "prizePool")]);
    this.set({ monBalance: mon, pool });
  }

  async refreshClaimable(ids: number[]) {
    const claimable = { ...this.state.claimable };
    await Promise.all(ids.map(async (id) => (claimable[id] = await read<bigint>(this.ctx, "claimable", [this.ctx.account.address, BigInt(id)]))));
    this.set({ claimable });
  }

  private ingestTail: Promise<unknown> = Promise.resolve();

  /** Applies contract logs once each (the poller and our own receipts may both deliver them).
   *  Calls run one after another so a slow batch can never overwrite a newer one. `head` is the
   *  chain head the logs came with; it dates older logs (a backlog) by their block. */
  ingest(logs: Log[], head?: number) {
    const run = this.ingestTail.then(() => this.ingestNow(logs, head));
    this.ingestTail = run.catch(() => undefined);
    return run;
  }

  private async ingestNow(logs: Log[], head?: number) {
    const parsed = parseEventLogs({ abi: this.ctx.config.abi, logs }) as any[];
    const fresh = parsed.filter((l) => {
      const k = `${l.transactionHash}:${l.logIndex}`;
      if (this.seen.has(k)) return false;
      this.seen.add(k);
      return true;
    });
    if (!fresh.length) return;

    const players = { ...this.state.players };
    const balances = { ...this.state.balances };
    let trades = this.state.trades;
    let chainEvents = this.state.chainEvents;
    const now = Date.now();
    const at = (block: bigint) => (head ? now - Math.max(0, head - Number(block)) * 400 : now);
    const touchedClaims = new Set<number>();
    const touchedBalances = new Set<number>();
    let moment = this.state.moment;

    for (const l of fresh) {
      const key = `${l.transactionHash}:${l.logIndex}`;
      if (l.eventName === "Trade") {
        const id = Number(l.args.playerId);
        const p = players[id];
        if (p) {
          const t = at(l.blockNumber);
          const history = [...p.history, { t, price: l.args.newPrice as bigint }].sort((x, y) => x.t - y.t).slice(-HISTORY);
          // A backlog trade older than anything we had becomes the reference price for the % change.
          const openPrice = t < p.history[0].t ? (l.args.newPrice as bigint) : p.openPrice;
          // Supply and price only move forward: an older log never overwrites a newer state.
          const newer = t >= p.history[p.history.length - 1].t;
          players[id] = {
            ...p,
            supply: newer ? l.args.newSupply : p.supply,
            price: newer ? l.args.newPrice : p.price,
            openPrice,
            history,
          };
        }
        const trader = (l.args.trader as string).toLowerCase();
        const mine = trader === this.me;
        if (mine) touchedBalances.add(id);
        trades = [
          {
            key,
            t: at(l.blockNumber),
            playerId: id,
            trader: l.args.trader,
            isBuy: l.args.isBuy,
            amount: Number(l.args.amount),
            value: l.args.value,
            bot: this.bots.has(trader),
            mine,
            block: Number(l.blockNumber),
          },
          ...trades,
        ].slice(0, TRADES);
      } else if (l.eventName === "MatchEvent") {
        const playerId = Number(l.args.playerId);
        const ev: ChainEvent = {
          key,
          t: at(l.blockNumber),
          matchId: Number(l.args.matchId),
          playerId,
          kind: EVENT_KINDS[Number(l.args.kind)],
          minute: Number(l.args.minute),
          dividend: l.args.dividend,
          snapshotBlock: Number(l.args.snapshotBlock),
          eligibleSupply: l.args.eligibleSupply,
          txHash: l.transactionHash,
        };
        if (ev.dividend > 0n) {
          // Everyone we have seen trade this player is a candidate holder; ask the chain what
          // each held at the snapshot block and split the dividend the same way the contract does.
          const recent = now - ev.t < 120_000; // older goals: only our own share matters
          const candidates = [
            ...new Set([this.me, ...(recent ? trades : []).filter((t) => t.playerId === playerId).map((t) => t.trader.toLowerCase())]),
          ];
          const held = await Promise.all(
            candidates.map((a) => read<bigint>(this.ctx, "balanceAt", [BigInt(playerId), a, ev.snapshotBlock])),
          );
          ev.earners = candidates
            .map((a, i) => ({
              address: a,
              share: ev.eligibleSupply > 0n ? (held[i] * ev.dividend) / ev.eligibleSupply : 0n,
              bot: this.bots.has(a),
              mine: a === this.me,
            }))
            .filter((e) => e.share > 0n)
            .sort((x, y) => (y.share > x.share ? 1 : y.share < x.share ? -1 : 0));
          ev.myShare = ev.earners.find((e) => e.mine)?.share ?? 0n;
          touchedClaims.add(playerId);
        }
        ev.myHeldNow = balances[playerId] || 0n;
        chainEvents = [ev, ...chainEvents].slice(0, 100);
        if (moment && moment.feed.player === playerId && moment.feed.kind === ev.kind && moment.feed.minute === ev.minute) {
          moment = { ...moment, chain: ev };
        }
      } else if (l.eventName === "Claimed" && (l.args.user as string).toLowerCase() === this.me) {
        touchedClaims.add(Number(l.args.playerId));
      }
    }
    this.set({ players, balances, trades, chainEvents, moment });
    if (touchedClaims.size) void this.refreshClaimable([...touchedClaims]);
    if (touchedBalances.size) await this.refreshBalances([...touchedBalances]);
  }

  /** Balances are re-read rather than added up from logs, so a log seen twice or a log from
   *  before the page loaded can never double-count. */
  async refreshBalances(ids: number[]) {
    const vals = await Promise.all(ids.map((id) => read<bigint>(this.ctx, "balanceOf", [BigInt(id), this.ctx.account.address])));
    const balances = { ...this.state.balances };
    ids.forEach((id, i) => (balances[id] = vals[i]));
    this.set({ balances });
  }
}

function sameEvent(a: FeedItem, b: FeedItem) {
  return a.player === b.player && a.kind === b.kind && a.minute === b.minute;
}

export function useStore<T>(store: Store, select: (s: State) => T): T {
  return select(useSyncExternalStore(store.subscribe, store.getSnapshot));
}

export function buyTotal(supply: bigint, n: bigint) {
  const cost = n * BASE_PRICE + SLOPE * (n * supply + (n * (n - 1n)) / 2n);
  return cost + (cost * FEE_BPS) / 10000n;
}

export function sellPayout(supply: bigint, n: bigint) {
  if (n > supply) return 0n;
  const from = supply - n;
  const refund = n * BASE_PRICE + SLOPE * (n * from + (n * (n - 1n)) / 2n);
  return refund - (refund * FEE_BPS) / 10000n;
}
