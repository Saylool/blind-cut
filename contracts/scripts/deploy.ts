import { TASK_NODE_GET_PROVIDER } from "hardhat/builtin-tasks/task-names";
import { artifacts, ethers, network, run } from "hardhat";
import { DeploymentError, reportDeploymentError } from "./deploy-errors";

async function deploy() {
  const target = process.env.BLIND_CUT_TARGET ?? "local";
  if (target !== "local" && target !== "sepolia") {
    throw new DeploymentError("INVALID_TARGET", "Set BLIND_CUT_TARGET to local or sepolia.");
  }

  if (target === "local") {
    if (network.name !== "hardhat") {
      throw new DeploymentError("WRONG_NETWORK", "Local dry-run requires the in-process Hardhat FHEVM mock.");
    }
    // Initialize the mock through the plugin's node hook without opening an RPC port.
    await run(TASK_NODE_GET_PROVIDER);
    const chain = await ethers.provider.getNetwork();
    if (chain.chainId !== 31337n) {
      throw new DeploymentError("WRONG_NETWORK", "Local dry-run requires the in-process Hardhat FHEVM mock.");
    }
    const contract = await ethers.deployContract("BlindCut");
    const tx = contract.deploymentTransaction();
    if (tx) console.log(`Deployment transaction: ${tx.hash}`);
    await contract.waitForDeployment();
    const receipt = await tx?.wait();
    if (!receipt || receipt.status !== 1)
      throw new DeploymentError("DEPLOY_RECEIPT_FAILED", "Local deployment receipt missing or failed.");
    // A crate deal reaches the mock executor and ACL, verifying their initialization.
    const [, joiner] = await ethers.getSigners();
    const matchId = await contract.createMatch.staticCall();
    const match = await contract.createMatch();
    await match.wait();
    const deal = await contract.connect(joiner).joinAndDeal(matchId);
    await deal.wait();
    const { crates } = await contract.getRoundHandles(matchId, 0);
    if (new Set(crates).size !== 6 || crates.includes(ethers.ZeroHash)) {
      throw new DeploymentError("SMOKE_CHECK_FAILED", "Local deployment could not deal six distinct crate handles.");
    }
    console.log(`Local dry-run chain ${chain.chainId}: BlindCut ${await contract.getAddress()}`);
    console.log(`Deployment gas: ${receipt.gasUsed}`);
    console.log("Mock smoke check: six distinct encrypted crate handles.");
    return;
  }

  const rpcUrl = process.env.SEPOLIA_RPC_URL;
  const privateKey = process.env.DEPLOYER_PRIVATE_KEY;
  if (!rpcUrl || !privateKey) {
    throw new DeploymentError("MISSING_ENV", "Set SEPOLIA_RPC_URL and DEPLOYER_PRIVATE_KEY in the environment.");
  }

  // The provider queries the chain before the script constructs a deployer.
  const request = new ethers.FetchRequest(rpcUrl);
  request.timeout = 15_000;
  const provider = new ethers.JsonRpcProvider(request);
  try {
    const chain = await provider.send("eth_chainId", []);
    if (BigInt(chain) !== 11155111n) {
      throw new DeploymentError("WRONG_NETWORK", "Expected Sepolia chain 11155111.");
    }

    const { abi, bytecode } = await artifacts.readArtifact("BlindCut");
    const factory = new ethers.ContractFactory(abi, bytecode, new ethers.Wallet(privateKey, provider));
    const contract = await factory.deploy();
    const tx = contract.deploymentTransaction();
    if (tx) console.log(`Deployment transaction: ${tx.hash}`);
    await contract.waitForDeployment();
    console.log(`Sepolia chain 11155111: BlindCut ${await contract.getAddress()}`);
  } finally {
    provider.destroy();
  }
}

deploy().catch((error: unknown) => {
  reportDeploymentError(error);
  process.exitCode = 1;
});
