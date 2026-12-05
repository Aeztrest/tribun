import {
  createPublicClient,
  createWalletClient,
  defineChain,
  formatEther,
  http,
  type Abi,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
  type WalletClient,
} from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

export type Player = { id: number; team: "home" | "away"; name: string; pos: string; number?: number };
export type MatchData = {
  matchId: number;
  title: string;
  note: string;
  home: { name: string; short: string; color: string };
  away: { name: string; short: string; color: string };
  players: Player[];
  events: { minute: number; kind: string; player: number; at?: number }[];
  duration?: number;
  periods?: { start: number; minute: number }[];
  result?: string | null;
  credit?: string;
};

/** Where the Tribün server lives. Empty = same origin (local dev through the Vite proxy);
 *  on Vercel set VITE_SERVER_URL to the Render service, e.g. https://tribun-server.onrender.com */
export const SERVER = String(import.meta.env.VITE_SERVER_URL || "").replace(/\/$/, "");
export const api = (path: string) => `${SERVER}/api${path}`;

export type AppConfig = {
  network: string;
  chainId: number;
  chainName: string;
  rpcUrl: string;
  explorer: string | null;
  address: Address;
  startBlock: number;
  match: MatchData;
  abi: Abi;
  bots: Address[];
  oracle: Address;
  adminLocked?: boolean;
  hasTrack?: boolean;
  /** Optional match video from the server env (never committed). */
  video: { url: string; kind: "file" | "youtube"; sync: Record<number, number> } | null;
  shootoutStart: number;
  duration: number;
  totalMarkets: number;
  credit: string;
};

export const EVENT_KINDS = ["Goal", "Assist", "Save", "CleanSheet", "YellowCard", "RedCard", "OwnGoal"] as const;
export const KIND_TR: Record<string, string> = {
  Goal: "Gol",
  Assist: "Asist",
  Save: "Kurtarış",
  CleanSheet: "Gol yemedi",
  YellowCard: "Sarı kart",
  RedCard: "Kırmızı kart",
  OwnGoal: "Kendi kalesine",
};

export type Chainctx = {
  config: AppConfig;
  chain: Chain;
  publicClient: PublicClient;
  account: PrivateKeyAccount;
  wallet: WalletClient;
};

export async function loadChain(): Promise<Chainctx> {
  const config = (await (await fetch(api("/config"))).json()) as AppConfig;
  // Local chain goes through the Vite proxy; on testnet transactions go through the server's
  // RPC proxy, which spreads them over the free public RPCs.
  const rpcUrl = config.network === "localhost" ? `${location.origin}/rpc` : api("/rpc");
  const chain = defineChain({
    id: config.chainId,
    name: config.chainName,
    nativeCurrency: { name: "MON", symbol: "MON", decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
    blockTime: 400,
  });
  const publicClient = createPublicClient({ chain, transport: http(rpcUrl), pollingInterval: 400 }) as PublicClient;

  // Browser wallet: a key kept in this browser only, so buying needs no pop-up. Testnet only.
  const storageKey = `tribun.key.${config.chainId}`;
  let pk = localStorage.getItem(storageKey) as Hex | null;
  if (!pk) {
    pk = generatePrivateKey();
    localStorage.setItem(storageKey, pk);
  }
  const account = privateKeyToAccount(pk);
  const wallet = createWalletClient({ account, chain, transport: http(rpcUrl), pollingInterval: 400 });
  return { config, chain, publicClient, account, wallet };
}

let syncSupported = true;

// Monad reserve balance: an account under 10 MON may only dip below its reserve if it sent no
// other transaction in the last 3 blocks (~1.2 s); otherwise the transaction reverts. Phone
// wallets hold well under 10 MON, so we space our own transactions at least that far apart.
const RESERVE_GAP_MS = 1400;
let lastTxAt = 0;
let chainTail: Promise<unknown> = Promise.resolve();

/** Sends a contract write and returns the receipt plus how long it took. Uses Monad's
 *  eth_sendRawTransactionSync (receipt in the same call) and falls back where it is missing. */
export async function writeTimed(
  ctx: Chainctx,
  functionName: string,
  args: readonly unknown[],
  value?: bigint,
): Promise<{ receipt: TransactionReceipt; ms: number; sync: boolean }> {
  // One transaction at a time, spaced by the reserve-balance gap.
  const run = chainTail.then(async () => {
    const wait = lastTxAt + RESERVE_GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try {
      return await sendNow(ctx, functionName, args, value);
    } finally {
      lastTxAt = Date.now();
    }
  });
  chainTail = run.catch(() => undefined);
  return run;
}

async function sendNow(
  ctx: Chainctx,
  functionName: string,
  args: readonly unknown[],
  value?: bigint,
): Promise<{ receipt: TransactionReceipt; ms: number; sync: boolean }> {
  const started = performance.now();
  const params = {
    address: ctx.config.address,
    abi: ctx.config.abi,
    functionName,
    args,
    value,
    account: ctx.account,
    chain: ctx.chain,
  } as any;
  if (syncSupported) {
    try {
      const receipt = (await (ctx.wallet as any).writeContractSync(params)) as TransactionReceipt;
      if (receipt.status !== "success") throw new Error("İşlem geri alındı");
      return { receipt, ms: Math.round(performance.now() - started), sync: true };
    } catch (e: any) {
      const msg = String(e?.details || e?.shortMessage || e?.message || e);
      if (!/sendRawTransactionSync|method.*not.*(found|supported|exist)|-32601|does not exist/i.test(msg)) throw e;
      syncSupported = false;
    }
  }
  const hash = await ctx.wallet.writeContract(params);
  const receipt = await ctx.publicClient.waitForTransactionReceipt({ hash, pollingInterval: 100 });
  if (receipt.status !== "success") throw new Error("İşlem geri alındı");
  return { receipt, ms: Math.round(performance.now() - started), sync: false };
}

// Reads go through the Tribün server, which answers a whole batch with one multicall. Public
// RPCs rate-limit hard, so phones never poll the chain themselves; they only send transactions.
type Pending = { functionName: string; args: readonly unknown[]; resolve: (v: any) => void; reject: (e: unknown) => void };
let queue: Pending[] = [];
let scheduled = false;

const toWire = (x: any): any => (typeof x === "bigint" ? { $n: x.toString() } : Array.isArray(x) ? x.map(toWire) : x);
export const reviveBig = (x: any): any =>
  Array.isArray(x)
    ? x.map(reviveBig)
    : x && typeof x === "object"
      ? "$n" in x
        ? BigInt(x.$n)
        : Object.fromEntries(Object.entries(x).map(([k, v]) => [k, reviveBig(v)]))
      : x;

async function flush() {
  scheduled = false;
  const batch = queue.splice(0, 150);
  if (queue.length) schedule();
  try {
    const res = await fetch(api("/read"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ calls: batch.map((c) => ({ functionName: c.functionName, args: toWire(c.args) })) }),
    });
    const body = reviveBig(await res.json());
    if (!res.ok) throw new Error(body.error);
    batch.forEach((c, i) => c.resolve(body[i]));
  } catch (e) {
    batch.forEach((c) => c.reject(e));
  }
}
function schedule() {
  if (scheduled) return;
  scheduled = true;
  setTimeout(flush, 0);
}

export function read<T>(_ctx: Chainctx, functionName: string, args: readonly unknown[] = []): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    queue.push({ functionName, args, resolve, reject });
    schedule();
  });
}

export async function monBalance(address: string): Promise<bigint> {
  const res = await fetch(api(`/balance/${address}`));
  return reviveBig(await res.json()).balance as bigint;
}

export const mon = (wei: bigint | undefined, digits = 3) => {
  if (wei === undefined) return "–";
  const n = Number(formatEther(wei));
  return n.toLocaleString("tr-TR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
};

export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function errorText(e: any): string {
  const s = String(e?.shortMessage || e?.message || e);
  if (/insufficient funds/i.test(s)) return "Bakiye yetersiz. Cüzdanı doldur.";
  if (/Closed|0x1cdde67b/.test(s)) return "Geç kaldın: tahmin kilitlendi.";
  if (/BadAmount|0x749b5939/.test(s)) return "Bir tahmine en fazla 1 MON.";
  if (/geri alındı/.test(s)) return "İşlem geri alındı; bir saniye bekleyip tekrar dene.";
  return s.length > 120 ? s.slice(0, 120) + "…" : s;
}
