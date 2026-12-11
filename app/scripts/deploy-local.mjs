// Deploys BlindCut to the local FHEVM mock node using the node's unlocked dev
// account #0 (no private key involved) and writes public/local-deployment.json,
// which the app reads in local mode.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { ContractFactory, JsonRpcProvider } from "ethers";

const here = dirname(fileURLToPath(import.meta.url));
const CHAIN_DIR = process.env.CHAIN_DIR ?? "/tmp/blindcut-chain";
const RPC = process.env.RPC_URL ?? "http://127.0.0.1:8545";
const artifact = JSON.parse(readFileSync(join(CHAIN_DIR, "artifacts/contracts/BlindCut.sol/BlindCut.json"), "utf8"));

const provider = new JsonRpcProvider(RPC);
const net = await provider.getNetwork();
if (net.chainId !== 31337n) throw new Error(`refusing to deploy: chainId ${net.chainId} is not the local mock (31337)`);
const signer = await provider.getSigner(0);
const factory = new ContractFactory(artifact.abi, artifact.bytecode, signer);
const c = await factory.deploy();
const rcpt = await c.deploymentTransaction().wait();
const address = await c.getAddress();
const out = { address, chainId: 31337, deployer: await signer.getAddress(), blockNumber: rcpt.blockNumber, deployedAt: new Date().toISOString() };
writeFileSync(join(here, "../public/local-deployment.json"), JSON.stringify(out, null, 2) + "\n");
console.log(`BlindCut deployed at ${address} (gas ${rcpt.gasUsed}) -> public/local-deployment.json`);
