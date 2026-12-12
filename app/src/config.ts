// Runtime configuration. Values come from Vite env vars (.env.local / .env.sepolia, or
// scripts/build-pages.sh for the public demo), overridden by URL params without a rebuild:
//   ?net=sepolia | ?net=local    network (both ways, on any host)
//   ?contract=0x...              contract address (default: VITE_CONTRACT_ADDRESS)
//   ?watch=<matchId>             public spectator view
// No secrets live here: only public RPC URL, chain id and contract address.

export type NetworkMode = "local" | "sepolia";

const env = import.meta.env;
const params = new URLSearchParams(window.location.search);

const asMode = (v: string | null | undefined): NetworkMode | undefined =>
  v === "local" || v === "sepolia" ? v : undefined;
const asAddress = (v: string | null | undefined): string | undefined =>
  v && /^0x[0-9a-fA-F]{40}$/.test(v) ? v : undefined;

export function parseWatchId(value: string | null | undefined): bigint | null {
  if (!value || !/^\d{1,78}$/.test(value)) return null;
  const id = BigInt(value);
  return id > 0n && id < 2n ** 256n ? id : null;
}

export const DEMO_MATCH_ID = parseWatchId(env.VITE_DEMO_MATCH_ID);
export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

// Without an explicit network, a page served from localhost talks to the local mock
// node and any other host (the public GitHub Pages demo) targets Sepolia, so the
// public page never tries to reach 127.0.0.1:8545.
const isLocalHost = ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
const defaultMode: NetworkMode = env.DEV || isLocalHost ? "local" : "sepolia";

// The network the build-time values (VITE_RPC_URL, VITE_CHAIN_ID, VITE_CONTRACT_ADDRESS,
// VITE_EXPLORER_URL) were written for. Pages builds (scripts/build-pages.sh) bake Sepolia values.
const buildNetwork: NetworkMode = asMode(env.VITE_NETWORK) ?? "sepolia";

// Precedence: ?net= (both ways) > VITE_NETWORK > host default.
const mode: NetworkMode = asMode(params.get("net")) ?? asMode(env.VITE_NETWORK) ?? defaultMode;
// Build-time values only apply when the page runs on the network they were built for,
// so `?net=local` on a Sepolia build never points at the Sepolia contract or RPC.
const fromBuild = mode === buildNetwork;
const buildRpc = fromBuild ? (env.VITE_RPC_URL as string | undefined) : undefined;
const buildChain = fromBuild && env.VITE_CHAIN_ID ? Number(env.VITE_CHAIN_ID) : undefined;
const buildContract = fromBuild ? asAddress(env.VITE_CONTRACT_ADDRESS as string | undefined) : undefined;
const buildExplorer = fromBuild ? (env.VITE_EXPLORER_URL as string | undefined) : undefined;
const publicSepoliaRpc = "https://ethereum-sepolia-rpc.publicnode.com";

export const config = {
  mode,
  // Empty RPC URL on Sepolia = read through the injected wallet's provider.
  rpcUrl: buildRpc ?? (mode === "local" ? "http://127.0.0.1:8545" : ""),
  chainId: buildChain ?? (mode === "local" ? 31337 : 11155111),
  // ?contract=0x... overrides the build-time default (VITE_CONTRACT_ADDRESS).
  contractAddress: asAddress(params.get("contract")) ?? buildContract ?? "",
  explorerUrl: (buildExplorer ?? (mode === "sepolia" ? "https://sepolia.etherscan.io" : "")).replace(/\/$/, ""),
  // Local mode only: which unlocked hardhat dev account this window plays as.
  localAccount: 0,
};

// `?player=B` or `?account=1` selects the second dev account in local mode.
{
  const acct = params.get("account");
  const player = params.get("player");
  config.localAccount = acct !== null ? Number(acct) : player === "B" ? 1 : 0;
}

export const spectatorRpcUrl = config.rpcUrl || publicSepoliaRpc;

export function firstContractBlock(address: string, head: number): number {
  // Block 12323089 comes from the Sepolia deployment transaction receipt:
  // 0x7f534c10df43bbf0d0682bcad4d436635f816d421f8e12681f93d1011bda8403
  return config.chainId === 11155111 && address.toLowerCase() === "0x348612ca852e7099fd283126778a380bfd5fc0fa"
    ? 12_323_089
    : Math.max(0, head - 50_000);
}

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
