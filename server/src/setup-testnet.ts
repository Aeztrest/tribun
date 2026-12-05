// Creates ../.env with fresh Monad Testnet keys (deployer, oracle, bot mnemonic) if it does not
// exist yet, then prints the addresses to fund from the faucet. The .env file is git-ignored.
//   npm run setup:testnet
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, formatEther, http } from "viem";
import { english, generateMnemonic, generatePrivateKey, mnemonicToAccount, privateKeyToAccount } from "viem/accounts";
import { monadTestnet } from "viem/chains";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const envFile = path.join(root, ".env");

if (!fs.existsSync(envFile)) {
  fs.writeFileSync(
    envFile,
    [
      "# Monad Testnet only. Never put mainnet keys here. This file is git-ignored.",
      "MONAD_RPC_URL=https://testnet-rpc.monad.xyz",
      `DEPLOYER_KEY=${generatePrivateKey()}`,
      `ORACLE_KEY=${generatePrivateKey()}`,
      `BOT_MNEMONIC=${generateMnemonic(english)}`,
      "BOTS=10",
      "BOT_FUND=0.3",
      "FAUCET_AMOUNT=0.2",
      "HOUSE_FUND=3",
      "",
    ].join("\n"),
    { mode: 0o600 },
  );
  console.log("Created .env with new testnet keys.");
} else {
  console.log(".env already exists; reading it.");
}

const env = Object.fromEntries(
  fs.readFileSync(envFile, "utf8").split("\n").map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)).filter(Boolean).map((m) => [m![1], m![2]]),
);
const client = createPublicClient({ chain: monadTestnet, transport: http(env.MONAD_RPC_URL || undefined) });
const deployer = privateKeyToAccount(env.DEPLOYER_KEY as `0x${string}`);
const oracle = privateKeyToAccount(env.ORACLE_KEY as `0x${string}`);
const bot0 = mnemonicToAccount(env.BOT_MNEMONIC);

for (const [name, a] of [["deployer", deployer], ["oracle", oracle], ["bot #0", bot0]] as const) {
  let bal = "?";
  try {
    bal = formatEther(await client.getBalance({ address: a.address }));
  } catch {}
  console.log(`${name.padEnd(9)} ${a.address}  ${bal} MON`);
}
console.log(`
Fund the deployer from https://testnet.monad.xyz (it pays for the deploy, the house that seeds
every market, the bots and the in-app faucet). Send the oracle 10 MON or more: under 10 MON,
Monad's reserve rule spaces its open/lock/resolve transactions 1.4 s apart.`);
