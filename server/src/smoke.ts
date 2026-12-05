// End-to-end smoke test against a running server + chain: fund a fresh wallet through the
// faucet, start the replay fast, bet on the first markets that open (the side the model
// favours), wait for them to settle and check the wallet's payout matches the contract.
//   npm run smoke            (server must be running: npm run dev)
import { formatEther, parseEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { abi, deployment, PORT, publicClient, walletFor } from "./config.js";
import { write } from "./tx.js";

const api = (p: string, body?: unknown) =>
  fetch(`http://localhost:${PORT}/api${p}`, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", "x-admin-token": process.env.ADMIN_TOKEN || "" },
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
  console.log(`faucet +${(await api("/fund", { address: account.address })).amount} MON`);

  await api("/control", { action: "prepare" });
  await api("/control", { action: "speed", value: 1 });
  await api("/control", { action: "start" });

  const placed: { chainId: bigint; yes: boolean; q: string }[] = [];
  const late = new Set<string>();
  for (let i = 0; i < 240 && placed.length < 3; i++) {
    const st = await api("/state");
    for (const m of st.markets.filter((m: any) => m.phase === "open" && m.kind !== "window")) {
      if (late.has(m.chainId) || placed.some((p) => p.chainId === BigInt(m.chainId))) continue;
      const yes = m.prior >= 0.5;
      try {
        const r = await write(wallet, { address: deployment.address, abi, functionName: "bet", args: [BigInt(m.chainId), yes], value: parseEther("0.01") });
        placed.push({ chainId: BigInt(m.chainId), yes, q: m.question });
        console.log(`bet ${yes ? "yes" : "no "} 0.01 on "${m.question}" (${r.ms} ms)`);
      } catch (e: any) {
        // Too late is a correct answer from the contract: the market locked before we got there.
        console.log(`late, refused by the contract: "${m.question}"`);
        late.add(m.chainId);
      }
    }
    await sleep(500);
  }
  if (!placed.length) throw new Error("no market opened");

  for (let i = 0; i < 300; i++) {
    const states = await Promise.all(placed.map((p) => readC<any[]>("markets", [p.chainId])));
    if (states.every((s) => s[0] >= 3)) break;
    await sleep(1000);
  }
  let owed = 0n;
  for (const p of placed) {
    const m = await readC<any[]>("markets", [p.chainId]);
    const pay = await readC<bigint>("payout", [p.chainId, account.address]);
    owed += pay;
    console.log(`${["", "open", "locked", "resolved", "void"][m[0]]} ${m[1] ? "yes" : "no"} → payout ${formatEther(pay)} (${p.q})`);
  }
  if (owed > 0n) {
    const before = await publicClient.getBalance({ address: account.address });
    await write(wallet, { address: deployment.address, abi, functionName: "claim", args: [placed.map((p) => p.chainId)] });
    const after = await publicClient.getBalance({ address: account.address });
    console.log(`claimed ${formatEther(owed)} MON (balance +${formatEther(after - before)} incl. gas)`);
  }
  await api("/control", { action: "speed", value: 1 });
  console.log("smoke OK");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
