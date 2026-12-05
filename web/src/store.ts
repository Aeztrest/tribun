import { useSyncExternalStore } from "react";
import { parseEventLogs, type Address, type Hex, type Log } from "viem";
import { read, type Chainctx, EVENT_KINDS } from "./chain";

export const BASE_PRICE = 10n ** 16n; // 0.01 MON
export const SLOPE = 5n * 10n ** 14n; // 0.0005 MON
export const FEE_BPS = 300n;

export type ServerState = {
  matchId: number;
  status: "pre" | "live" | "paused" | "ended";
  minute: number;
  second: number;
  speed: number;
  score: { home: number; away: number };
  feed: FeedItem[];
  nextEventMinute: number | null;
  network: string;
};

export type FeedItem = {
  minute: number;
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
};

const HISTORY = 240;
const TRADES = 600;

export class Store {
  state: State = { ready: false, connected: false, players: {}, balances: {}, claimable: {}, block: 0, trades: [], chainEvents: [] };
  private listeners = new Set<() => void>();
  private seen = new Set<string>();
  private lastBlock = 0n;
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

  async start() {
    this.connectWs();
    const { ctx } = this;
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
    const latest = await ctx.publicClient.getBlockNumber();
    this.lastBlock = latest;
    this.set({ ready: true, players, balances, claimable, block: Number(latest) });
    await this.refreshWallet();
    void this.loop();
    setInterval(() => void this.refreshWallet(), 3000);
  }

  private connectWs() {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.onopen = () => this.set({ connected: true });
    ws.onclose = () => {
      this.set({ connected: false });
      setTimeout(() => this.connectWs(), 1000);
    };
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.type === "state") this.set({ server: msg.state });
      if (msg.type === "event" && ["Goal", "RedCard", "OwnGoal"].includes(msg.item.kind)) {
        this.set({ moment: { feed: msg.item, shownAt: Date.now() } });
      }
      if (msg.type === "event-confirmed" && this.state.moment && sameEvent(this.state.moment.feed, msg.item)) {
        this.set({ moment: { ...this.state.moment, feed: msg.item } });
      }
    };
  }

  dismissMoment() {
    this.set({ moment: undefined });
  }

  async refreshWallet() {
    const { ctx } = this;
    const [monBalance, pool] = await Promise.all([
      ctx.publicClient.getBalance({ address: ctx.account.address }),
      read<bigint>(ctx, "prizePool"),
    ]);
    this.set({ monBalance, pool });
  }

  async refreshClaimable(ids: number[]) {
    const claimable = { ...this.state.claimable };
    await Promise.all(ids.map(async (id) => (claimable[id] = await read<bigint>(this.ctx, "claimable", [this.ctx.account.address, BigInt(id)]))));
    this.set({ claimable });
  }

  private async loop() {
    for (;;) {
      try {
        const latest = await this.ctx.publicClient.getBlockNumber();
        if (latest > this.lastBlock) {
          let from = this.lastBlock + 1n;
          while (from <= latest) {
            const to = from + 99n < latest ? from + 99n : latest;
            const logs = await this.ctx.publicClient.getLogs({ address: this.ctx.config.address, fromBlock: from, toBlock: to });
            await this.ingest(logs);
            from = to + 1n;
          }
          this.lastBlock = latest;
          this.set({ block: Number(latest) });
        }
      } catch (e) {
        console.warn("poll failed", e);
      }
      await new Promise((r) => setTimeout(r, 400));
    }
  }

  /** Applies contract logs once each (the poller and our own receipts may both deliver them). */
  async ingest(logs: Log[]) {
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
    const touchedClaims = new Set<number>();
    let moment = this.state.moment;

    for (const l of fresh) {
      const key = `${l.transactionHash}:${l.logIndex}`;
      if (l.eventName === "Trade") {
        const id = Number(l.args.playerId);
        const p = players[id];
        if (p) {
          const history = [...p.history, { t: now, price: l.args.newPrice as bigint }].slice(-HISTORY);
          players[id] = { ...p, supply: l.args.newSupply, price: l.args.newPrice, history };
        }
        const trader = (l.args.trader as string).toLowerCase();
        const mine = trader === this.me;
        if (mine) balances[id] = (balances[id] || 0n) + (l.args.isBuy ? 1n : -1n) * (l.args.amount as bigint);
        trades = [
          {
            key,
            t: now,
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
          t: now,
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
          const heldAtSnap = await read<bigint>(this.ctx, "balanceAt", [BigInt(playerId), this.ctx.account.address, ev.snapshotBlock]);
          ev.myShare = ev.eligibleSupply > 0n ? (heldAtSnap * ev.dividend) / ev.eligibleSupply : 0n;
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
