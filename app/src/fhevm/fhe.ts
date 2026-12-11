// Thin FHEVM client wrapper.
//  - sepolia: @zama-fhe/relayer-sdk (web build) against the public Zama relayer.
//  - local:   @fhevm/mock-utils MockFhevmInstance against a `hardhat node` running the
//             FHEVM hardhat plugin (it answers the fhevm_relayer_* JSON-RPC methods).
// Both expose the same FhevmInstance surface; we only use userDecrypt and publicDecrypt.
import { JsonRpcProvider, type Signer } from "ethers";
import type { FhevmInstance } from "@zama-fhe/relayer-sdk/web";
import { config } from "../config";

export type PublicProof = {
  clearValue: bigint;
  abiEncodedClearValues: string;
  decryptionProof: string;
};

let instancePromise: Promise<FhevmInstance> | null = null;

export function getFhevm(): Promise<FhevmInstance> {
  if (!instancePromise) instancePromise = createFhevm().catch((e) => {
    instancePromise = null;
    throw e;
  });
  return instancePromise;
}

async function createFhevm(): Promise<FhevmInstance> {
  const sdk = await import("@zama-fhe/relayer-sdk/web");
  // Single-threaded WASM: no cross-origin-isolation headers needed on the host.
  await sdk.initSDK({ thread: 0 });
  if (config.mode === "sepolia") {
    const eth = (window as unknown as { ethereum?: unknown }).ethereum;
    if (!eth) throw new Error("No browser wallet found (window.ethereum)");
    return sdk.createInstance({ ...sdk.SepoliaConfig, network: eth as never });
  }
  const mock = await import("@fhevm/mock-utils");
  const rpc = new JsonRpcProvider(config.rpcUrl);
  const meta = (await rpc.send("fhevm_relayer_metadata", [])) as {
    ACLAddress: `0x${string}`;
    KMSVerifierAddress: `0x${string}`;
    InputVerifierAddress: `0x${string}`;
    chainId: number;
  };
  const kms = await mock.contracts.KMSVerifier.create(rpc, meta.KMSVerifierAddress);
  const iv = await mock.contracts.InputVerifier.create(rpc, meta.InputVerifierAddress);
  const inst = await mock.MockFhevmInstance.create(
    rpc,
    rpc,
    {
      aclContractAddress: meta.ACLAddress,
      kmsContractAddress: meta.KMSVerifierAddress,
      inputVerifierContractAddress: meta.InputVerifierAddress,
      chainId: Number(meta.chainId),
      gatewayChainId: Number(kms.gatewayChainId),
      verifyingContractAddressDecryption: kms.gatewayDecryptionAddress,
      verifyingContractAddressInputVerification: iv.gatewayInputVerificationAddress,
    },
    { inputVerifierProperties: iv.inputVerifierProperties, kmsVerifierProperties: kms.kmsVerifierProperties },
  );
  return inst as unknown as FhevmInstance;
}

// One EIP-712 user-decryption authorization per (user, contract) per page session,
// so a player signs once and can re-inspect crates in both rounds.
type Auth = { publicKey: string; privateKey: string; signature: string; start: number; days: number };
const authCache = new Map<string, Auth>();

async function getAuth(inst: FhevmInstance, signer: Signer, contract: string): Promise<Auth> {
  const user = await signer.getAddress();
  const key = `${user.toLowerCase()}:${contract.toLowerCase()}`;
  const hit = authCache.get(key);
  if (hit) return hit;
  const kp = inst.generateKeypair();
  // Backdate a minute: a wall clock slightly ahead of the KMS clock would otherwise get the
  // request rejected as not yet valid.
  const start = Math.floor(Date.now() / 1000) - 60;
  const days = 1;
  const eip712 = inst.createEIP712(kp.publicKey, [contract], start, days);
  const signature = await signer.signTypedData(
    eip712.domain as never,
    { UserDecryptRequestVerification: [...eip712.types.UserDecryptRequestVerification] },
    eip712.message as never,
  );
  const auth = { publicKey: kp.publicKey, privateKey: kp.privateKey, signature, start, days };
  authCache.set(key, auth);
  return auth;
}

/** Private decryption: only works for handles the contract ACL-granted to `signer`. */
export async function userDecrypt(signer: Signer, contract: string, handles: string[]): Promise<Record<string, bigint>> {
  const inst = await getFhevm();
  const auth = await getAuth(inst, signer, contract);
  const user = await signer.getAddress();
  const res = await inst.userDecrypt(
    handles.map((h) => ({ handle: h, contractAddress: contract })),
    auth.privateKey,
    auth.publicKey,
    auth.signature.replace(/^0x/, ""),
    [contract],
    user,
    auth.start,
    auth.days,
  );
  const out: Record<string, bigint> = {};
  for (const h of handles) {
    const v = (res as Record<string, unknown>)[h] ?? (res as Record<string, unknown>)[h.toLowerCase()];
    out[h] = typeof v === "bigint" ? v : BigInt(String(v));
  }
  return out;
}

/** Public decryption of one handle marked publicly decryptable, with the KMS proof. */
export async function publicDecrypt(handle: string): Promise<PublicProof> {
  const inst = await getFhevm();
  const r = await inst.publicDecrypt([handle]);
  const values = r.clearValues as Record<string, unknown>;
  const v = values[handle] ?? values[handle.toLowerCase()] ?? Object.values(values)[0];
  return {
    clearValue: typeof v === "bigint" ? v : BigInt(String(v)),
    abiEncodedClearValues: r.abiEncodedClearValues,
    decryptionProof: r.decryptionProof,
  };
}

// ---------- bounded retries ----------
// A freshly dealt or freshly revealed handle can take a few seconds to reach the Zama
// gateway on Sepolia (including the ACL grant, which reaches the gateway a little after the
// block). Decrypt calls for handles the player is entitled to therefore retry with backoff;
// only a wallet rejection fails at once. The ledger "peek" demo does not use this helper.
export type RetryInfo = { attempt: number; max: number; waitMs: number; error: string };

const PERMANENT = /user rejected|user denied|ACTION_REJECTED|\b4001\b/i;

export async function withRetry<T>(what: string, fn: () => Promise<T>, onRetry?: (info: RetryInfo) => void): Promise<T> {
  const local = config.mode === "local";
  const max = local ? 3 : 5;
  const baseMs = local ? 500 : 2000;
  let lastMsg = "";
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const err = e as { shortMessage?: string; message?: string; code?: unknown };
      lastMsg = err.shortMessage ?? err.message ?? String(e);
      if (PERMANENT.test(`${lastMsg} ${String(err.code ?? "")}`)) throw e;
      if (attempt >= max) break;
      const waitMs = Math.round(baseMs * 2 ** (attempt - 1) * (0.85 + Math.random() * 0.3));
      onRetry?.({ attempt: attempt + 1, max, waitMs, error: lastMsg });
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  throw new Error(
    `${what} did not succeed after ${max} attempts (last error: ${lastMsg}). ` +
      "The gateway may still be processing this value; wait a few seconds and try again.",
  );
}
