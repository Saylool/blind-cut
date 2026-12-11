import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The relayer SDK ships its own WASM (tfhe_bg.wasm, kms_lib_bg.wasm) loaded via
// `new URL(..., import.meta.url)`. Excluding it from dependency pre-bundling keeps
// those URLs valid in dev; Rollup copies the .wasm files as assets in build.
// @fhevm/mock-utils (local mode only) imports "@zama-fhe/relayer-sdk/node";
// we alias it to the browser build, which exports the same classes.
export default defineConfig(({ command, isPreview }) => ({
  // GitHub Pages serves the build at https://saylool.github.io/blind-cut/; `vite preview`
  // serves the same build under the same base so local e2e runs exercise the real paths.
  base: command === "build" || isPreview ? "/blind-cut/" : "/",
  plugins: [react()],
  resolve: {
    alias: {
      "@zama-fhe/relayer-sdk/node": "@zama-fhe/relayer-sdk/web",
    },
  },
  optimizeDeps: {
    exclude: ["@zama-fhe/relayer-sdk", "@fhevm/mock-utils"],
  },
  worker: { format: "es" },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 8000,
  },
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
}));
