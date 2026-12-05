import type { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox-viem";
import * as fs from "fs";
import * as path from "path";

// Load ../.env without a dependency (DEPLOYER_KEY, ORACLE_ADDRESS, MONAD_RPC_URL).
const envFile = path.join(__dirname, "..", ".env");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

const key = process.env.DEPLOYER_KEY;

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.28",
    settings: { optimizer: { enabled: true, runs: 200 }, viaIR: true, evmVersion: "cancun" },
  },
  networks: {
    // Local chain that mines a block every 400 ms, like Monad. Blocks may share a timestamp (as on
    // Monad); otherwise each 400 ms block adds a second and chain time races ahead of the wall
    // clock, which would close every market's on-chain betting window early.
    hardhat: { mining: { auto: true, interval: 400 }, allowBlocksWithSameTimestamp: true },
    localhost: { url: "http://127.0.0.1:8545" },
    monadTestnet: {
      url: process.env.MONAD_RPC_URL || "https://testnet-rpc.monad.xyz",
      chainId: 10143,
      accounts: key ? [key] : [],
    },
  },
  // Monad Testnet contracts are verified through Monad's Sourcify instance (no API key needed).
  sourcify: {
    enabled: true,
    apiUrl: "https://sourcify-api-monad.blockvision.org",
    browserUrl: "https://testnet.monadexplorer.com",
  },
  etherscan: { enabled: false },
};

export default config;
