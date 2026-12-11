// Copies the contract worker's ABI (source of truth) into the app.
// Usage: npm run sync-abi
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "../../contracts/abi/BlindCut.json");
const dst = join(here, "../src/contract/BlindCut.json");
if (!existsSync(src)) {
  console.error(`ABI not found at ${src}`);
  process.exit(1);
}
const raw = JSON.parse(readFileSync(src, "utf8"));
const abi = Array.isArray(raw) ? raw : raw.abi;
writeFileSync(dst, JSON.stringify(abi, null, 2) + "\n");
writeFileSync(join(here, "../src/contract/abi-source.json"), JSON.stringify({ provisional: false, syncedFrom: "contracts/abi/BlindCut.json", syncedAt: new Date().toISOString() }, null, 2) + "\n");
console.log(`synced ${abi.length} ABI entries -> src/contract/BlindCut.json`);
