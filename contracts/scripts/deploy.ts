import hre from "hardhat";
import * as fs from "fs";
import * as path from "path";
import { parseEther, getAddress, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

// Deploys TribunMarket, registers the demo match's players, creates the match and seeds the
// prize pool. Writes shared/deployments/<network>.json and shared/abi/TribunMarket.json.
//
//   npx hardhat run scripts/deploy.ts --network localhost
//   npx hardhat run scripts/deploy.ts --network monadTestnet
//
// Env: ORACLE_ADDRESS or ORACLE_KEY (defaults to the second local account), POOL_SEED in MON (default 2).

const shared = path.join(__dirname, "..", "..", "shared");

async function main() {
  const match = JSON.parse(fs.readFileSync(path.join(shared, "matches", "demo.json"), "utf8"));
  const wallets = await hre.viem.getWalletClients();
  const publicClient = await hre.viem.getPublicClient();
  const deployer = wallets[0];

  const oracle = getAddress(
    process.env.ORACLE_ADDRESS ||
      (process.env.ORACLE_KEY && hre.network.name !== "localhost" ? privateKeyToAccount(process.env.ORACLE_KEY as Hex).address : "") ||
      wallets[1]?.account.address ||
      deployer.account.address,
  );
  const poolSeed = parseEther(process.env.POOL_SEED || "2");

  console.log(`network   ${hre.network.name}`);
  console.log(`deployer  ${deployer.account.address}`);
  console.log(`oracle    ${oracle}`);

  const market = await hre.viem.deployContract("TribunMarket", [oracle]);
  const startBlock = await publicClient.getBlockNumber();
  console.log(`market    ${market.address}`);

  const wait = async (hash: `0x${string}`) => publicClient.waitForTransactionReceipt({ hash });

  const players = match.players as { id: number; name: string; team: string; pos: string }[];
  const teamName = (t: string) => match[t].name as string;
  await wait(
    await market.write.registerPlayers([
      players.map((p) => BigInt(p.id)),
      players.map((p) => p.name),
      players.map((p) => teamName(p.team)),
      players.map((p) => p.pos),
    ]),
  );
  await wait(await market.write.createMatch([BigInt(match.matchId), players.map((p) => BigInt(p.id))]));
  if (poolSeed > 0n) await wait(await market.write.fundPool({ value: poolSeed }));
  console.log(`players   ${players.length} registered, match ${match.matchId} scheduled, pool seeded`);

  const chainId = await publicClient.getChainId();
  fs.mkdirSync(path.join(shared, "deployments"), { recursive: true });
  fs.writeFileSync(
    path.join(shared, "deployments", `${hre.network.name}.json`),
    JSON.stringify(
      { network: hre.network.name, chainId, address: market.address, startBlock: Number(startBlock), matchId: match.matchId, oracle },
      null,
      2,
    ) + "\n",
  );

  const artifact = await hre.artifacts.readArtifact("TribunMarket");
  fs.mkdirSync(path.join(shared, "abi"), { recursive: true });
  fs.writeFileSync(path.join(shared, "abi", "TribunMarket.json"), JSON.stringify(artifact.abi, null, 2) + "\n");
  console.log(`wrote     shared/deployments/${hre.network.name}.json`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
