// Timeout end-to-end against the local FHEVM mock node: fast-forwards the chain clock
// with evm_increaseTime (local node only; the deployed contract keeps its real timeouts)
// and drives every claimTimeout path through the UI in two windows:
//   T1 lobby expiry (late join reverts TurnExpired, A closes the lobby)
//   T2 cutter misses the split deadline -> chooser claims the round (+1)
//   T3 round 2 not started in time (late startRound2 reverts) -> match closed
//   T4 proof window expires (late finalizeRound reverts) -> match closed, no point
// Prereqs as for e2e-local.mjs. Run it after the main e2e (it moves the chain clock).
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Contract, JsonRpcProvider } from "ethers";
import abi from "../src/contract/BlindCut.json" with { type: "json" };

const here = dirname(fileURLToPath(import.meta.url));
const SHOTS = join(here, "../shots");
mkdirSync(SHOTS, { recursive: true });
const APP = process.env.APP_URL ?? "http://127.0.0.1:4173/blind-cut"; // `vite preview` serves the build under its base path
const RPC = process.env.RPC_URL ?? "http://127.0.0.1:8545";
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";

const rpc = new JsonRpcProvider(RPC);
if ((await rpc.getNetwork()).chainId !== 31337n) throw new Error("timeout e2e only runs on the local mock (31337)");
const deployment = await (await fetch(`${APP}/local-deployment.json`)).json();
const bc = new Contract(deployment.address, abi, rpc);
const JOIN = Number(await bc.JOIN_TIMEOUT());
const TURN = Number(await bc.TURN_TIMEOUT());
const RESOLVE = Number(await bc.RESOLVE_TIMEOUT());
console.log(`timeouts: join ${JOIN}s, turn ${TURN}s, resolve ${RESOLVE}s`);
const warp = async (sec) => {
  await rpc.send("evm_increaseTime", [sec]);
  await rpc.send("evm_mine", []);
};

const browser = await chromium.launch({ executablePath: CHROME, headless: process.env.HEADLESS !== "0" });
const pages = [];
const mk = async (name, query) => {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log(`[${name}] pageerror: ${e.message}`));
  await page.goto(`${APP}/?${query}`);
  await page.getByTestId("wallet").waitFor();
  pages.push(page);
  return page;
};
const shots = [];
const shot = async (page, file) => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(SHOTS, file) });
  shots.push(file);
  console.log(`  shot ${file}`);
};
const assert = (c, msg) => {
  if (!c) throw new Error(`ASSERT: ${msg}`);
};
const idle = (p) => p.getByTestId("busy").waitFor({ state: "detached", timeout: 60000 });
const expectError = async (p, name) => {
  const e = p.getByTestId("error");
  await e.waitFor({ timeout: 30000 });
  const t = await e.textContent();
  assert(t.includes(name), `expected ${name}, got: ${t}`);
  return t;
};
const dismiss = async (p) => {
  if (await p.getByTestId("error").count()) await p.getByTestId("error").click();
};

async function newMatch(A, B, { join = true } = {}) {
  await A.goto(`${APP}/?player=A&autofinalize=0`);
  await A.getByTestId("create-match").click();
  await A.getByTestId("share-link").waitFor({ timeout: 30000 });
  const id = new URL(A.url()).searchParams.get("match");
  await B.goto(`${APP}/?player=B&autofinalize=0&match=${id}`);
  if (join) {
    await B.getByTestId("join-open").click();
    await B.getByTestId("round-label").filter({ hasText: "1 of 2" }).waitFor({ timeout: 30000 });
    await A.getByTestId("round-label").filter({ hasText: "1 of 2" }).waitFor({ timeout: 30000 });
  } else await B.getByTestId("join-open").waitFor();
  return id;
}

const A = await mk("A", "player=A&autofinalize=0");
const B = await mk("B", "player=B&autofinalize=0");

// ---- T1: lobby expiry ----
console.log("T1 lobby expiry");
let id = await newMatch(A, B, { join: false });
await A.getByTestId("join-deadline").filter({ hasText: "closes in" }).waitFor();
await warp(JOIN + 5);
await A.getByTestId("claim-timeout").waitFor({ timeout: 15000 });
await B.getByTestId("join-open").click();
const t1err = await expectError(B, "TurnExpired");
console.log(`   late join: ${t1err.slice(0, 140)}`);
await shot(B, "20-timeout-late-join-turnexpired.png");
await shot(A, "21-timeout-lobby-claim.png");
await A.getByTestId("claim-timeout").click();
await A.getByTestId("match-closed").filter({ hasText: "LOBBY EXPIRED" }).waitFor({ timeout: 30000 });
await shot(A, "22-timeout-lobby-expired.png");
console.log(`   match #${id} lobby expired`);

// ---- T2: cutter misses the split -> chooser claims; T3: round 2 never started ----
console.log("T2 split timeout + T3 intermission expiry");
await dismiss(B);
id = await newMatch(A, B);
await warp(TURN + 5);
await B.getByTestId("claim-timeout").waitFor({ timeout: 15000 });
assert((await A.getByTestId("claim-timeout").count()) === 0, "the late cutter must not be offered a claim");
await A.getByTestId("timeout-bar").waitFor();
await shot(B, "23-timeout-chooser-claims-split.png");
await B.getByTestId("claim-timeout").click();
await B.getByTestId("round-verdict").filter({ hasText: "PLAYER B WINS ROUND 1 ON TIMEOUT" }).waitFor({ timeout: 30000 });
assert((await B.getByTestId("score-b").textContent()) === "1", "B gets the forfeit point");
await shot(B, "24-timeout-round-won.png");

await warp(TURN + 5);
await A.getByTestId("start-round2").click();
const t3err = await expectError(A, "TurnExpired");
console.log(`   late startRound2: ${t3err.slice(0, 140)}`);
await shot(A, "25-timeout-late-round2-turnexpired.png");
await dismiss(A);
await A.getByTestId("claim-timeout").click();
await A.getByTestId("match-expired").waitFor({ timeout: 30000 });
const r3 = await A.getByTestId("match-result").textContent();
assert(r3.includes("PLAYER B WINS"), `T3 result: ${r3}`);
await shot(A, "26-timeout-intermission-expired.png");
console.log(`   match #${id}: ${r3}`);

// ---- T4: proof window expires ----
console.log("T4 resolve expiry");
id = await newMatch(A, B);
for (const i of [0, 1, 2]) await A.getByTestId(`part-crate-${i}`).click();
await A.getByTestId("lock-split").click();
await idle(A);
await B.getByTestId("take-X").click();
await B.getByTestId("finalize").waitFor({ timeout: 60000 });
await idle(B);
await warp(RESOLVE + 5);
await B.getByTestId("claim-timeout").waitFor({ timeout: 15000 });
await B.getByTestId("finalize").click();
const t4err = await expectError(B, "TurnExpired");
console.log(`   late finalizeRound: ${t4err.slice(0, 140)}`);
await shot(B, "27-timeout-late-finalize-turnexpired.png");
await dismiss(B);
await B.getByTestId("claim-timeout").click();
await B.getByTestId("match-expired").waitFor({ timeout: 30000 });
const r4 = await B.getByTestId("match-result").textContent();
assert(r4.includes("MATCH DRAW") && r4.includes("0 : 0"), `T4 result: ${r4}`);
await shot(B, "28-timeout-resolve-expired.png");
console.log(`   match #${id}: ${r4}`);

await browser.close();
console.log(`TIMEOUT E2E PASS · ${shots.length} screenshots`);
