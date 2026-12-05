// End-to-end smoke test against a running server + chain: fund a fresh wallet through the
// faucet, buy the first goalscorer, play the match fast, check the dividend arrives and claim it.
//   npm run smoke            (server must be running: npm run dev)
import { formatEther, parseEventLogs, type Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { abi, deployment, match, PORT, publicClient, walletFor } from "./config.js";
import { write } from "./tx.js";

const api = (p: string, body?: unknown) =>
  fetch(`http://localhost:${PORT}${p}`, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => {
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    return j;
  });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const readC = <T>(functionName: string, args: unknown[]) =>
  publicClient.readContract({ address: deployment.address, abi, functionName, args }) as Promise<T>;

async function main() {
  const account = privateKeyToAccount(generatePrivateKey());
  const wallet = walletFor(account);
  console.log(`wallet ${account.address}`);

  const funded = await api("/fund", { address: account.address });
  console.log(`faucet +${funded.amount} MON`);

  const firstGoal = match.events.find((e) => e.kind === "Goal")!;
  const pid = BigInt(firstGoal.player);
  const [, , total] = await readC<bigint[]>("buyQuote", [pid, 5n]);
  const bought = await write(wallet, { address: deployment.address, abi, functionName: "buy", args: [pid, 5n, total], value: total });
  console.log(`bought 5 shares of player ${pid} in ${bought.ms} ms (sync=${bought.sync})`);

  await api("/control", { action: "new" });
  await api("/control", { action: "speed", value: 120 });
  await sleep(12_000); // let the purchase age past the 25-block snapshot window (~10 s)
  await api("/control", { action: "start" });

  for (let i = 0; i < 120; i++) {
    const st = await api("/state");
    const done = st.feed.find((f: any) => f.kind === "Goal" && f.player === firstGoal.player && f.txHash);
    if (done) {
      console.log(`${done.minute}' goal by ${done.playerName}: dividend ${done.dividend} MON, oracle tx ${done.ms} ms`);
      break;
    }
    await sleep(500);
  }

  const owed = await readC<bigint>("claimable", [account.address as Address, pid]);
  console.log(`claimable ${formatEther(owed)} MON`);
  if (owed === 0n) throw new Error("expected a dividend for a holder from before the snapshot");

  const claimed = await write(wallet, { address: deployment.address, abi, functionName: "claim", args: [[pid]] });
  const [log] = parseEventLogs({ abi, logs: claimed.receipt.logs, eventName: "Claimed" }) as any[];
  console.log(`claimed ${formatEther(log.args.amount)} MON in ${claimed.ms} ms`);
  await api("/control", { action: "pause" });
  console.log("SMOKE OK");
}

main().catch((e) => {
  console.error("SMOKE FAILED:", e?.shortMessage || e);
  process.exit(1);
});
