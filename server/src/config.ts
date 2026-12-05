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

export type Deployment = { network: string; chainId: number; address: Address; startBlock: number; matchId: number; oracle: Address };
export type MatchPlayer = { id: number; team: "home" | "away"; name: string; pos: string };
export type MatchEventSpec = { minute: number; kind: EventKindName; player: number };
export type MatchData = {
  matchId: number;
  title: string;
  home: { name: string; short: string; color: string };
  away: { name: string; short: string; color: string };
  players: MatchPlayer[];
  events: MatchEventSpec[];
};

export const EVENT_KINDS = ["Goal", "Assist", "Save", "CleanSheet", "YellowCard", "RedCard", "OwnGoal"] as const;
export type EventKindName = (typeof EVENT_KINDS)[number];

export const deployment = readJson<Deployment>(`shared/deployments/${NETWORK}.json`);
export const abi = readJson<Abi>("shared/abi/TribunMarket.json");
export const match = readJson<MatchData>("shared/match.json");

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
