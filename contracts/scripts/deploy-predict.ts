import hre from "hardhat";
import * as fs from "fs";
import * as path from "path";
import { formatEther, getAddress, parseEther, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

// Deploys TribunPredict and funds the house that seeds every market.
// Writes shared/deployments/<network>-predict.json and shared/abi/TribunPredict.json.
//
//   npx hardhat run scripts/deploy-predict.ts --network localhost
//   npx hardhat run scripts/deploy-predict.ts --network monadTestnet
//
// Env: ORACLE_ADDRESS or ORACLE_KEY (local: second account), HOUSE_FUND in MON (local 20, testnet 3).

const shared = path.join(__dirname, "..", "..", "shared");

async function main() {
  const local = hre.network.name === "localhost" || hre.network.name === "hardhat";
  const [deployer, second] = await hre.viem.getWalletClients();
  const publicClient = await hre.viem.getPublicClient();
  const oracle = getAddress(
    process.env.ORACLE_ADDRESS ||
      (process.env.ORACLE_KEY && !local ? privateKeyToAccount(process.env.ORACLE_KEY as Hex).address : "") ||
      second?.account.address ||
      deployer.account.address,
  );
  const fund = parseEther(process.env.HOUSE_FUND || (local ? "20" : "3"));

  console.log(`network   ${hre.network.name}`);
  console.log(`deployer  ${deployer.account.address}`);
  console.log(`oracle    ${oracle}`);
  const c = await hre.viem.deployContract("TribunPredict", [oracle]);
  const startBlock = await publicClient.getBlockNumber();
  console.log(`predict   ${c.address}`);
  if (fund > 0n) await publicClient.waitForTransactionReceipt({ hash: await c.write.fundHouse({ value: fund }) });
  console.log(`house     ${formatEther(fund)} MON`);

  const chainId = await publicClient.getChainId();
  fs.mkdirSync(path.join(shared, "deployments"), { recursive: true });
  fs.writeFileSync(
    path.join(shared, "deployments", `${hre.network.name}-predict.json`),
    JSON.stringify({ network: hre.network.name, chainId, address: c.address, startBlock: Number(startBlock), oracle }, null, 2) + "\n",
  );
  const artifact = await hre.artifacts.readArtifact("TribunPredict");
  fs.mkdirSync(path.join(shared, "abi"), { recursive: true });
  fs.writeFileSync(path.join(shared, "abi", "TribunPredict.json"), JSON.stringify(artifact.abi, null, 2) + "\n");
  console.log(`wrote     shared/deployments/${hre.network.name}-predict.json`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
