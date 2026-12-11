// Run through deploy-sepolia.sh (key arrives via env to this child process only).
// Never prints or writes the private key.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ethers, network } from "hardhat";
import { DeploymentError, reportDeploymentError } from "./deploy-errors";

const SEPOLIA = 11155111n;
const DOC_DEPLOY_GAS = 1_995_488n; // Round-two mock deployment gas

async function main() {
  const yerel = process.env.DEPLOY_YEREL === "1";
  const kuru = process.env.DEPLOY_KURU === "1";
  const signers = await ethers.getSigners();
  if (signers.length === 0) throw new DeploymentError("MISSING_ENV", "DEPLOYER_PRIVATE_KEY ortamda tanimli degil.");
  const deployer = signers[0];
  const provider = ethers.provider;
  const address = await deployer.getAddress();
  console.log(`Deployer adresi (acik): ${address}`);

  const chainId = (await provider.getNetwork()).chainId;
  if (yerel) {
    if (chainId !== 31337n)
      throw new DeploymentError("WRONG_NETWORK", `--yerel modu sadece yerel Hardhat zincirinde (31337) calisir; zincir ${chainId}.`);
    console.log("Yerel mod: zincir 31337.");
  } else if (chainId !== SEPOLIA) {
    throw new DeploymentError("WRONG_NETWORK", `Zincir ${chainId}. Beklenen 11155111 (Sepolia).`);
  } else {
    console.log("Zincir dogru: Sepolia (11155111).");
  }

  const factory = await ethers.getContractFactory("BlindCut", deployer);
  const deployTx = await factory.getDeployTransaction();
  let gas = DOC_DEPLOY_GAS;
  try {
    const est = await provider.estimateGas({ ...deployTx, from: address });
    if (est > gas) gas = est;
  } catch {
    // keep the documented figure
  }
  const fee = await provider.getFeeData();
  const gasPrice = fee.maxFeePerGas ?? fee.gasPrice ?? 0n;
  const needed = (gas * gasPrice * 15n) / 10n;
  const balance = await provider.getBalance(address);
  console.log(`Gas tahmini: ${gas}, gas fiyati: ${ethers.formatUnits(gasPrice, "gwei")} gwei`);
  console.log(`Gereken (x1.5 pay): ${ethers.formatEther(needed)} ETH | Bakiye: ${ethers.formatEther(balance)} ETH`);
  if (balance < needed) {
    const eksik = needed - balance;
    throw new DeploymentError(
      "INSUFFICIENT_FUNDS",
      `Bakiye yetersiz. Eksik yaklasik ${ethers.formatEther(eksik)} Sepolia ETH. ` +
        `Faucet'ten ${address} adresine ETH al, sonra tekrar calistir.`,
    );
  }
  if (kuru) {
    console.log("Kuru calisma (--kuru): bakiye yeterli, deploy YAPILMADI.");
    return;
  }

  console.log("BlindCut deploy ediliyor...");
  const contract = await factory.deploy();
  const tx = contract.deploymentTransaction();
  if (tx) console.log(`Tx hash: ${tx.hash}`);
  const receipt = await tx?.wait(yerel ? 1 : 2);
  if (!receipt || receipt.status !== 1)
    throw new DeploymentError("DEPLOY_RECEIPT_FAILED", "Deploy makbuzu eksik veya basarisiz.");
  const contractAddress = await contract.getAddress();

  const dir = join(__dirname, "..", "deployments");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, yerel ? "yerel.json" : "sepolia.json");
  writeFileSync(
    file,
    JSON.stringify(
      {
        contract: "BlindCut",
        address: contractAddress,
        txHash: receipt.hash,
        blockNumber: receipt.blockNumber,
        chainId: Number(chainId),
        network: network.name,
        deployer: address,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(`Kontrat adresi: ${contractAddress}`);
  console.log(`Blok: ${receipt.blockNumber} | Zincir: ${chainId}`);
  console.log(`Kaydedildi: deployments/${yerel ? "yerel" : "sepolia"}.json`);
}

main().catch((error: unknown) => {
  reportDeploymentError(error);
  process.exitCode = 1;
});
