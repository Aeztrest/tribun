import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createWalletClient,
  fallback,
  http,
  type Abi,
  type Account,
  type Address,
  type Chain,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hardhat, monadTestnet } from "viem/chains";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// Minimal .env loader (no dependency). Values already in the environment win.
const envFile = path.join(ROOT, ".env");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

export const NETWORK = process.env.NETWORK || "localhost";
const isLocal = NETWORK === "localhost";

// Hardhat's public, well-known development keys. Only ever used against the local node.
const HARDHAT_KEYS = {
  deployer: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  oracle: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
} as const;
export const HARDHAT_MNEMONIC = "test test test test test test test test test test test junk";

export const chain: Chain = isLocal ? hardhat : monadTestnet;

// No paid RPC: spread load over the free public Monad Testnet endpoints and fall through to the
// next one on 429. Only some of them accept eth_sendRawTransactionSync, so writes use those.
const list = (v: string | undefined, d: string[]) => (v ? v.split(",").map((x) => x.trim()).filter(Boolean) : d);
export const READ_RPCS = isLocal
  ? ["http://127.0.0.1:8545"]
  : list(process.env.READ_RPCS, [
      "https://testnet-rpc.monad.xyz",
      "https://rpc-testnet.monadinfra.com",
      "https://rpc.ankr.com/monad_testnet",
      "https://monad-testnet.drpc.org",
    ]);
export const WRITE_RPCS = isLocal
  ? ["http://127.0.0.1:8545"]
  : list(process.env.WRITE_RPCS, ["https://testnet-rpc.monad.xyz", "https://rpc-testnet.monadinfra.com", "https://rpc.ankr.com/monad_testnet"]);
if (process.env.MONAD_RPC_URL && !isLocal) {
  READ_RPCS.unshift(process.env.MONAD_RPC_URL);
  WRITE_RPCS.unshift(process.env.MONAD_RPC_URL);
}
for (const l of [READ_RPCS, WRITE_RPCS]) l.splice(0, l.length, ...new Set(l));
export const rpcUrl = WRITE_RPCS[0];
const pool = (urls: string[]) =>
  urls.length === 1 ? http(urls[0], { retryCount: 3 }) : fallback(urls.map((u) => http(u, { retryCount: 1, timeout: 15_000 })), { retryCount: 2 });

function readJson<T>(rel: string): T {
  const file = path.join(ROOT, rel);
  if (!fs.existsSync(file)) throw new Error(`Missing ${rel}. Deploy first: cd contracts && npm run deploy:${NETWORK}`);
  return JSON.parse(fs.readFileSync(file, "utf8")) as T;
}

export type Deployment = { network: string; chainId: number; address: Address; startBlock: number; oracle: Address };
export type MatchPlayer = { id: number; team: "home" | "away"; name: string; pos: string; number?: number };
export type MatchData = {
  matchId: number;
  title: string;
  home: { name: string; short: string; color: string };
  away: { name: string; short: string; color: string };
  players: MatchPlayer[];
  /** Goals and cards for the scoreboard and the event feed (`at`: timeline seconds). */
  events: { at: number; minute: number; kind: string; player: number }[];
  /** Replay length of regular and extra time in timeline seconds. */
  duration?: number;
  /** Where each period starts on the timeline and which broadcast minute it starts at. */
  periods?: { start: number; minute: number }[];
  result?: string | null;
  credit?: string;
};

/** One prediction market from tools/build_markets.py. Server-only: `outcome` must never reach a
 *  browser before the market resolves. Times are seconds on the replay timeline. */
export type MarketSpec = {
  id: number;
  kind: "attack" | "corner" | "freekick" | "penalty" | "shootout" | "window";
  open: number;
  lock: number;
  resolve: number;
  outcome: boolean;
  prior: number;
  question: string;
  analysis: string;
  team: "home" | "away";
  player: number | null;
  minute: number | null;
  xg?: number;
};
export type MarketsFile = { match: string; credit: string; duration: number; shootoutStart: number; markets: MarketSpec[] };

export const deployment = readJson<Deployment>(`shared/deployments/${NETWORK}-predict.json`);
export const abi = readJson<Abi>("shared/abi/TribunPredict.json");
/** Which replay to run: shared/matches/<MATCH>.json, its markets and (optional) pitch track. */
export const MATCH = process.env.MATCH || "wc2022-final";
export const match = readJson<MatchData>(`shared/matches/${MATCH}.json`);
export const markets = readJson<MarketsFile>(`shared/markets/${MATCH}.json`);
const trackFile = path.join(ROOT, `shared/tracks/${MATCH}.json`);
/** Ball and player positions for the live pitch, served as-is to browsers (null: synthetic pitch). */
export const track: string | null = fs.existsSync(trackFile) ? fs.readFileSync(trackFile, "utf8") : null;
/** End of the replay, shoot-out included. */
export const MATCH_END = markets.duration;
export const SHOOTOUT_START = markets.shootoutStart;
/** Timeline seconds to the broadcast clock (seconds), e.g. the start of extra time shows 90:00. */
export function displayClock(t: number) {
  const ps = match.periods ?? [{ start: 0, minute: 0 }];
  const p = [...ps].reverse().find((x) => t >= x.start) ?? ps[0];
  return p.minute * 60 + (t - p.start);
}

/** Optional match video (never committed): VIDEO_URL is a file URL or a YouTube id, VIDEO_SYNC the
 *  video second at which each period kicks off, e.g. "1:312,2:3420,3:6400,4:7380,5:8700". */
export const video = process.env.VIDEO_URL
  ? {
      url: process.env.VIDEO_URL,
      kind: /^[\w-]{11}$/.test(process.env.VIDEO_URL) ? ("youtube" as const) : ("file" as const),
      sync: Object.fromEntries(
        (process.env.VIDEO_SYNC || "")
          .split(",")
          .map((x) => x.split(":").map(Number))
          .filter((x) => x.length === 2 && x.every(Number.isFinite)),
      ) as Record<number, number>,
    }
  : null;

function key(name: "DEPLOYER_KEY" | "ORACLE_KEY", local: Hex): Hex {
  if (isLocal) return local;
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set in .env`);
  return v as Hex;
}

export const deployerAccount: Account = privateKeyToAccount(key("DEPLOYER_KEY", HARDHAT_KEYS.deployer));
export const oracleAccount: Account = privateKeyToAccount(key("ORACLE_KEY", HARDHAT_KEYS.oracle));

export const publicClient = createPublicClient({ chain, transport: pool(READ_RPCS), pollingInterval: 400 });
export const walletFor = (account: Account) =>
  createWalletClient({ account, chain, transport: pool(WRITE_RPCS), pollingInterval: 400 });

export const PORT = Number(process.env.PORT || 8787);
