// Runtime configuration. Values come from Vite env vars (.env.local / .env.sepolia),
// optionally overridden by URL params so the two-window demo needs no rebuild.
// No secrets live here: only public RPC URL, chain id and contract address.

export type NetworkMode = "local" | "sepolia";

const env = import.meta.env;
const params = new URLSearchParams(window.location.search);

// Without an explicit network, a build served from localhost talks to the local mock
// node and any other host (the public GitHub Pages demo) targets Sepolia, so the
// public page never tries to reach 127.0.0.1:8545.
const isLocalHost = ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
const defaultMode: NetworkMode = env.DEV || isLocalHost ? "local" : "sepolia";

export const config = {
  mode: ((params.get("net") ?? env.VITE_NETWORK ?? defaultMode) as NetworkMode),
  rpcUrl: "",
  chainId: 0,
  contractAddress: (params.get("contract") ?? (env.VITE_CONTRACT_ADDRESS as string | undefined) ?? "") as string,
  explorerUrl: ((env.VITE_EXPLORER_URL as string | undefined) ?? "").replace(/\/$/, ""),
  // Local mode only: which unlocked hardhat dev account this window plays as.
  localAccount: 0,
};

{
  const local = config.mode === "local";
  config.rpcUrl = (env.VITE_RPC_URL as string | undefined) ?? (local ? "http://127.0.0.1:8545" : "");
  config.chainId = Number(env.VITE_CHAIN_ID ?? (local ? 31337 : 11155111));
}

// `?player=B` or `?account=1` selects the second dev account in local mode.
{
  const acct = params.get("account");
  const player = params.get("player");
  config.localAccount = acct !== null ? Number(acct) : player === "B" ? 1 : 0;
}

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

export async function resolveContractAddress(): Promise<string> {
  if (config.contractAddress && config.contractAddress !== ZERO_ADDRESS) return config.contractAddress;
  if (config.mode === "local") {
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}local-deployment.json`, { cache: "no-store" });
      if (res.ok) {
        const j = (await res.json()) as { address?: string };
        if (j.address) return j.address;
      }
    } catch {
      /* fall through */
    }
  }
  return "";
}

export function txUrl(hash: string): string | null {
  return config.explorerUrl ? `${config.explorerUrl}/tx/${hash}` : null;
}
export function addressUrl(addr: string): string | null {
  return config.explorerUrl ? `${config.explorerUrl}/address/${addr}` : null;
}
