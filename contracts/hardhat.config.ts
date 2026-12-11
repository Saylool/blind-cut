import { createRequire } from "node:module";
import "@fhevm/hardhat-plugin";
import "@nomicfoundation/hardhat-chai-matchers";
import "@nomicfoundation/hardhat-ethers";
import "@nomicfoundation/hardhat-verify";
import "@typechain/hardhat";
import { TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD } from "hardhat/builtin-tasks/task-names";
import { subtask } from "hardhat/config";
import type { HardhatUserConfig } from "hardhat/config";

const loadModule = createRequire(__filename);

// Use the pinned npm compiler from the spike template.
subtask(TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD).setAction(async ({ solcVersion }) => {
  const longVersion: string = loadModule("solc").version();
  if (longVersion.split("+")[0] !== solcVersion) {
    throw new Error(`Installed solc ${longVersion} does not match configured version ${solcVersion}`);
  }
  return { compilerPath: loadModule.resolve("solc/soljson.js"), isSolcJs: true, version: solcVersion, longVersion };
});

// The deployer key is read only from the environment at runtime (never stored, no fallback).
// It is set by deploy-sepolia.sh for the child process only.
const rawKey = process.env.DEPLOYER_PRIVATE_KEY?.trim();
const deployerAccounts = rawKey && /^(0x)?[0-9a-fA-F]{64}$/.test(rawKey) ? [rawKey.startsWith("0x") ? rawKey : `0x${rawKey}`] : [];

const config: HardhatUserConfig = {
  defaultNetwork: "hardhat",
  networks: {
    hardhat: { chainId: 31337, loggingEnabled: false },
    sepolia: {
      url: process.env.SEPOLIA_RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com",
      chainId: 11155111,
      accounts: deployerAccounts,
    },
    // Used only by `deploy-sepolia.sh --yerel` against a local `hardhat node`.
    localhost: {
      url: "http://127.0.0.1:8545",
      accounts: deployerAccounts.length ? deployerAccounts : undefined,
    },
  },
  solidity: {
    version: "0.8.27",
    settings: {
      metadata: { bytecodeHash: "none" },
      optimizer: { enabled: true, runs: 800 },
      evmVersion: "cancun",
    },
  },
  // Source verification after deploy (printed by deploy-sepolia.sh, never run automatically).
  // Sourcify needs no API key. Etherscan is used only when ETHERSCAN_API_KEY is set.
  sourcify: { enabled: true },
  etherscan: {
    enabled: Boolean(process.env.ETHERSCAN_API_KEY),
    apiKey: process.env.ETHERSCAN_API_KEY ?? "",
  },
  typechain: {
    outDir: "types",
    target: "ethers-v6",
  },
};

export default config;
