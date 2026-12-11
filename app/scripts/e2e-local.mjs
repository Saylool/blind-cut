// End-to-end: two browser windows (Player A = dev account #0, Player B = dev #1)
// play a full 2-round BLIND CUT match against the local FHEVM mock node through the
// real UI, take screenshots of every screen into shots/, and check the publicly
// revealed outcome against a plaintext median reference (the script can combine both
// players' private views; neither player alone can).
//
// Prereqs: `npm run chain` (node on :8545), `npm run deploy:local`, `npm run build`,
// `npx vite preview` (port 4173). Env: APP_URL, CHROME (executable path), HEADLESS=0.
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const SHOTS = join(here, "../shots");
mkdirSync(SHOTS, { recursive: true });
const APP = process.env.APP_URL ?? "http://127.0.0.1:4173/blind-cut"; // `vite preview` serves the build under its base path
const CHROME = process.env.CHROME ?? "/usr/bin/google-chrome";

const browser = await chromium.launch({ executablePath: CHROME, headless: process.env.HEADLESS !== "0" });
const mk = async (name, query) => {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log(`[${name}] pageerror: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && console.log(`[${name}] console.error: ${m.text().slice(0, 300)}`));
  await page.goto(`${APP}/?${query}`);
  await page.getByTestId("wallet").waitFor();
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
const noError = async (page, where) => {
  const err = page.getByTestId("error");
  if (await err.count()) throw new Error(`${where}: UI error: ${await err.textContent()}`);
};
const median3 = (a, b, c) => [a, b, c].sort((x, y) => x - y)[1];
const grades = async (page, slots) => {
  const out = {};
  for (const s of slots) {
    const g = page.getByTestId(`grade-${s}`).first();
    await g.waitFor({ timeout: 30000 });
    out[s] = Number(await g.textContent());
  }
  return out;
};
const waitIdle = async (page) => page.getByTestId("busy").waitFor({ state: "detached", timeout: 60000 });

const A = await mk("A", "player=A&autofinalize=0");
const B = await mk("B", "player=B&autofinalize=0");
await shot(A, "01-lobby.png");

// ---- create + join ----
await A.getByTestId("create-match").click();
await A.getByTestId("share-link").waitFor({ timeout: 30000 });
const matchId = new URL(A.url()).searchParams.get("match");
console.log(`match #${matchId}`);
await shot(A, "02-waiting-for-opponent.png");
await B.goto(`${APP}/?player=B&autofinalize=0&match=${matchId}`);
await B.getByTestId("join-open").click();
await B.getByTestId("round-label").filter({ hasText: "1 of 2" }).waitFor({ timeout: 30000 });
await A.getByTestId("round-label").filter({ hasText: "1 of 2" }).waitFor({ timeout: 30000 });

async function playRound(ri, cutter, chooser, cutterName, chooserName) {
  const n = ri + 1;
  console.log(`-- round ${n}: cutter ${cutterName}, chooser ${chooserName}`);
  assert((await cutter.getByTestId("role-badge").textContent()) === "CUTTER", `round ${n} cutter badge`);
  assert((await chooser.getByTestId("role-badge").textContent()) === "CHOOSER", `round ${n} chooser badge`);
  if (ri === 0) {
    await shot(chooser, "03-table-sealed-chooser.png");
    await shot(cutter, "03b-cutter-sealed.png");
  }

  // private inspection (userDecrypt, EIP-712 signed by the dev account)
  await cutter.getByTestId("inspect").click();
  await chooser.getByTestId("inspect").click();
  const cg = await grades(cutter, [0, 1, 2]);
  const hg = await grades(chooser, [3, 4, 5]);
  await waitIdle(cutter);
  await waitIdle(chooser);
  // disjoint vision: the cutter's window must not show grades 3..5 and vice versa
  for (const s of [3, 4, 5]) assert((await cutter.getByTestId(`grade-${s}`).count()) === 0, `cutter sees crate ${s}`);
  for (const s of [0, 1, 2]) assert((await chooser.getByTestId(`grade-${s}`).count()) === 0, `chooser sees crate ${s}`);
  console.log(`   cutter sees ${JSON.stringify(cg)}, chooser sees ${JSON.stringify(hg)}`);
  if (ri === 0) {
    await shot(cutter, "04-cutter-view-decrypted.png");
    await shot(chooser, "05-chooser-view-decrypted.png");
  }

  // cutter strategy (round 1: poison-2 trap; round 2: pack-2), executed via drag & drop + clicks
  const mine = [0, 1, 2].sort((a, b) => cg[a] - cg[b]);
  const boxX = ri === 0 ? [mine[0], mine[1], 3] : [mine[1], mine[2], 4];
  const part = cutter;
  await part.getByTestId(`part-crate-${boxX[0]}`).dragTo(part.getByTestId("box-X"));
  await part.getByTestId(`part-crate-${boxX[1]}`).dragTo(part.getByTestId("box-X"));
  await part.getByTestId(`part-crate-${boxX[2]}`).click(); // click-to-assign fills Box X
  await part.getByTestId("lock-split").waitFor();
  await shot(part, ri === 0 ? "06-cutter-partition.png" : "12-round2-cutter-partition.png");
  await part.getByTestId("lock-split").click();
  await waitIdle(part);
  await noError(part, "submitSplit");

  // chooser picks the box with the higher guaranteed lower bound on what it can see
  await chooser.getByTestId("take-X").waitFor({ timeout: 30000 });
  if (ri === 0) await shot(cutter, "07-cutter-waiting.png");
  await shot(chooser, ri === 0 ? "08-chooser-pick.png" : "13-round2-chooser-pick.png");
  const boxY = [0, 1, 2, 3, 4, 5].filter((i) => !boxX.includes(i));
  const lo = (idx) => median3(...idx.map((i) => hg[i] ?? 0));
  const pickX = lo(boxX) >= lo(boxY);
  await chooser.getByTestId(pickX ? "take-X" : "take-Y").click();
  await chooser.getByTestId("finalize").waitFor({ timeout: 60000 });
  await waitIdle(chooser);
  await noError(chooser, "chooseLot");
  if (ri === 0) {
    await A.getByTestId("toggle-inspector").click();
    await cutter.getByTestId("finalize").waitFor({ timeout: 30000 });
    await shot(cutter, "09-resolving-with-inspector.png");
  }

  // settle: public decrypt of the outcome handle + finalizeRound (permissionless; cutter's window does it)
  await cutter.getByTestId("finalize").click();
  await cutter.getByTestId("round-verdict").waitFor({ timeout: 60000 });
  await chooser.getByTestId("round-verdict").waitFor({ timeout: 30000 });
  await noError(cutter, "finalizeRound");

  // plaintext reference: all six grades (known only by combining both windows)
  const all = { ...cg, ...hg };
  const chooserBox = pickX ? boxX : boxY;
  const cutterBox = pickX ? boxY : boxX;
  const mCh = median3(...chooserBox.map((i) => all[i]));
  const mCu = median3(...cutterBox.map((i) => all[i]));
  const expected = mCu > mCh ? "CUTTER WINS" : mCh > mCu ? "CHOOSER WINS" : "TIE";
  const verdict = await cutter.getByTestId("round-verdict").textContent();
  console.log(`   boxX=${JSON.stringify(boxX)} pick=${pickX ? "X" : "Y"} medians cutter=${mCu} chooser=${mCh} -> expected ${expected}; UI: ${verdict}`);
  assert(verdict.includes(expected), `round ${n} verdict mismatch`);
  return expected;
}

const r1 = await playRound(0, A, B, "A", "B");
await shot(A, "10-round1-verdict-A.png");
// negative ACL proof from the inspector: A tries to decrypt crate #3 (chooser-owned)
await A.getByTestId("peek").click();
await A.getByTestId("peek-log").waitFor({ timeout: 30000 });
const peekText = await A.getByTestId("peek-log").textContent();
assert(peekText.includes("REJECTED"), "unauthorized peek was not rejected");
console.log(`   peek: ${peekText.replace(/\s+/g, " ").slice(0, 200)}`);
await shot(A, "11-inspector-acl-peek-rejected.png");
await A.getByTestId("toggle-inspector").click();

// ---- round 2: roles swap ----
await B.getByTestId("start-round2").click();
await B.getByTestId("round-label").filter({ hasText: "2 of 2" }).waitFor({ timeout: 30000 });
await A.getByTestId("round-label").filter({ hasText: "2 of 2" }).waitFor({ timeout: 30000 });
const r2 = await playRound(1, B, A, "B", "A");

await A.getByTestId("match-result").waitFor({ timeout: 30000 });
await shot(A, "14-match-result-A.png");
await shot(B, "15-match-result-B.png");
const sa = Number(await A.getByTestId("score-a").textContent());
const sb = Number(await A.getByTestId("score-b").textContent());
const exp = { a: 0, b: 0 };
if (r1 === "CUTTER WINS") exp.a++;
if (r1 === "CHOOSER WINS") exp.b++;
if (r2 === "CUTTER WINS") exp.b++;
if (r2 === "CHOOSER WINS") exp.a++;
console.log(`final score A ${sa} : ${sb} B (expected ${exp.a} : ${exp.b}); ${await A.getByTestId("match-result").textContent()}`);
assert(sa === exp.a && sb === exp.b, "final score mismatch");
await A.getByTestId("toggle-inspector").click();
await shot(A, "16-final-inspector-txs.png");

await browser.close();
console.log(`E2E PASS · ${shots.length} screenshots in shots/`);
