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

export type Player = { id: number; team: "home" | "away"; name: string; pos: string };
export type MatchData = {
  matchId: number;
  title: string;
  note: string;
  home: { name: string; short: string; color: string };
  away: { name: string; short: string; color: string };
  players: Player[];
  events: { minute: number; kind: string; player: number }[];
};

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
  snapshotDelay: number;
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
  const config = (await (await fetch("/api/config")).json()) as AppConfig;
  // Local chain goes through the Vite proxy so phones on the same Wi-Fi work too.
  const rpcUrl = config.network === "localhost" ? `${location.origin}/rpc` : config.rpcUrl;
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

/** Sends a contract write and returns the receipt plus how long it took. Uses Monad's
 *  eth_sendRawTransactionSync (receipt in the same call) and falls back where it is missing. */
export async function writeTimed(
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

export function read<T>(ctx: Chainctx, functionName: string, args: readonly unknown[] = []): Promise<T> {
  return ctx.publicClient.readContract({ address: ctx.config.address, abi: ctx.config.abi, functionName, args }) as Promise<T>;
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
  if (/SlippageExceeded/.test(s)) return "Fiyat bu sırada değişti, tekrar dene.";
  if (/InsufficientShares/.test(s)) return "Bu kadar hissen yok.";
  return s.length > 120 ? s.slice(0, 120) + "…" : s;
}
