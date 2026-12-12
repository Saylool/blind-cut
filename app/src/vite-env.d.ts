/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_NETWORK?: string;
  readonly VITE_RPC_URL?: string;
  readonly VITE_CHAIN_ID?: string;
  readonly VITE_CONTRACT_ADDRESS?: string;
  readonly VITE_EXPLORER_URL?: string;
  readonly VITE_DEMO_MATCH_ID?: string;
}
