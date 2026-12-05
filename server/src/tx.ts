import type { Abi, Account, Address, TransactionReceipt, WalletClient } from "viem";
import { publicClient } from "./config.js";

// Monad returns the receipt in the same call (eth_sendRawTransactionSync). The local Hardhat
// node does not know that method, so we fall back to send + wait once and remember it.
let syncSupported = true;

export type SentTx = { receipt: TransactionReceipt; ms: number; sync: boolean };

// Monad reserve balance: an account under 10 MON reverts if it dips below its reserve within
// 3 blocks (~1.2 s) of its previous transaction. Bots and test wallets hold less than 10 MON,
// so each account's transactions are queued and spaced at least that far apart.
const RESERVE_GAP_MS = 1400;
const lanes = new Map<string, { tail: Promise<unknown>; lastAt: number }>();

// Accounts holding 10 MON or more are not limited by the reserve rule: no spacing needed.
// The oracle is funded above that so it can open, lock and resolve markets back to back.
const RICH = 10n * 10n ** 18n;
const richCache = new Map<string, { rich: boolean; at: number }>();
async function isRich(address: string) {
  const c = richCache.get(address);
  if (c && Date.now() - c.at < 30_000) return c.rich;
  try {
    const rich = (await publicClient.getBalance({ address: address as Address })) >= RICH;
    richCache.set(address, { rich, at: Date.now() });
    return rich;
  } catch {
    return false;
  }
}

export function write(
  wallet: WalletClient,
  params: { address: Address; abi: Abi; functionName: string; args?: readonly unknown[]; value?: bigint },
): Promise<SentTx> {
  const key = wallet.account!.address.toLowerCase();
  const lane = lanes.get(key) || { tail: Promise.resolve(), lastAt: 0 };
  lanes.set(key, lane);
  const run = lane.tail.then(async () => {
    const wait = (await isRich(key)) ? 0 : lane.lastAt + RESERVE_GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try {
      return await writeNow(wallet, params);
    } finally {
      lane.lastAt = Date.now();
    }
  });
  lane.tail = run.catch(() => undefined);
  return run;
}

async function writeNow(
  wallet: WalletClient,
  params: { address: Address; abi: Abi; functionName: string; args?: readonly unknown[]; value?: bigint },
): Promise<SentTx> {
  const started = performance.now();
  const base = { ...params, account: wallet.account as Account, chain: wallet.chain } as any;
  if (syncSupported) {
    try {
      const receipt = (await (wallet as any).writeContractSync(base)) as TransactionReceipt;
      if (receipt.status !== "success") throw new Error(`reverted: ${params.functionName} ${receipt.transactionHash}`);
      return { receipt, ms: Math.round(performance.now() - started), sync: true };
    } catch (e: any) {
      const msg = String(e?.details || e?.shortMessage || e?.message || e);
      if (!/sendRawTransactionSync|method.*not.*(found|supported|exist)|-32601|does not exist/i.test(msg)) throw e;
      syncSupported = false;
    }
  }
  const hash = await wallet.writeContract(base);
  const receipt = await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 100 });
  if (receipt.status !== "success") throw new Error(`reverted: ${params.functionName} ${hash}`);
  return { receipt, ms: Math.round(performance.now() - started), sync: false };
}

export async function send(wallet: WalletClient, to: Address, value: bigint): Promise<TransactionReceipt> {
  const hash = await wallet.sendTransaction({ to, value, account: wallet.account as Account, chain: wallet.chain });
  return publicClient.waitForTransactionReceipt({ hash, pollingInterval: 100 });
}

/** Monad runs execution 3 blocks behind consensus: a freshly funded account cannot send until
 *  the funding transfer is 3 blocks old (~1.2 s). Wait for that before handing the wallet over. */
export async function waitBlocksAfter(receipt: TransactionReceipt, blocks = 3n) {
  const target = receipt.blockNumber + blocks;
  for (let i = 0; i < 50; i++) {
    if ((await publicClient.getBlockNumber()) >= target) return;
    await new Promise((r) => setTimeout(r, 200));
  }
}
