// Wallet / provider wiring.
//  - local:   JSON-RPC to the hardhat node; signs with the node's unlocked dev account
//             (index from ?account= / ?player=), so no private key ever touches the app.
//  - sepolia: injected browser wallet (EIP-1193), with a switch-to-Sepolia helper.
import { BrowserProvider, JsonRpcProvider, type Signer, type Provider } from "ethers";
import { config, spectatorRpcUrl } from "./config";

export type Session = { signer: Signer; address: string; provider: Provider; readProvider: Provider };

type Eip1193 = {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(event: string, handler: (...args: unknown[]) => void): void;
};

// Sepolia reads: block-polling event subscriptions (eth_getLogs per new block) instead of
// server-side filters, which load-balanced public RPCs drop. 12 s blocks, so 4 s is enough.
const SEPOLIA_POLL_MS = 4000;
const injected = () => (window as unknown as { ethereum?: Eip1193 }).ethereum;

export function createReadProvider(url = spectatorRpcUrl): JsonRpcProvider {
  if (config.mode === "local") return new JsonRpcProvider(url, undefined, { pollingInterval: 500 });
  return new JsonRpcProvider(url, config.chainId, { staticNetwork: true, polling: true, pollingInterval: SEPOLIA_POLL_MS });
}

export function nextPollDelay(base: number, failures: number): number {
  const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
  const backoff = Math.min(8, 2 ** failures);
  const jitter = config.mode === "local" ? 1 : 0.8 + Math.random() * 0.4;
  return Math.min(60_000, Math.round(base * (hidden ? 4 : 1) * backoff * jitter));
}

let listening = false;

export async function connect(): Promise<Session> {
  if (config.mode === "local") {
    const provider = createReadProvider(config.rpcUrl);
    const signer = await provider.getSigner(config.localAccount);
    return { signer, address: await signer.getAddress(), provider, readProvider: provider };
  }
  const eth = injected();
  if (!eth) throw new Error("No browser wallet detected. Install MetaMask (or similar) to play on Sepolia.");
  await eth.request({ method: "eth_requestAccounts" });
  await ensureChain(eth);
  const provider = new BrowserProvider(eth as never, undefined, { polling: true, pollingInterval: SEPOLIA_POLL_MS });
  const signer = await provider.getSigner();
  const readProvider = config.rpcUrl.startsWith("http") ? createReadProvider(config.rpcUrl) : provider;
  // The signer is fixed at connect time: a wallet account or network switch reloads the page
  // so the table never acts with a stale account (each player needs their own wallet/profile).
  if (!listening) {
    listening = true;
    eth.on?.("accountsChanged", () => window.location.reload());
    eth.on?.("chainChanged", () => window.location.reload());
  }
  return { signer, address: await signer.getAddress(), provider, readProvider };
}

async function ensureChain(eth: Eip1193) {
  const hex = "0x" + config.chainId.toString(16);
  const current = (await eth.request({ method: "eth_chainId" })) as string;
  if (current?.toLowerCase() === hex) return;
  await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
}

export async function currentChainId(p: Provider): Promise<number> {
  return Number((await p.getNetwork()).chainId);
}
