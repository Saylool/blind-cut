// Practice mode: the same BLIND CUT rules played entirely in the browser against a bot.
// Plaintext only. Nothing is encrypted, signed or sent anywhere.
import { maskToIdx, median3 } from "./contract/client";

export const ALL = [0, 1, 2, 3, 4, 5];
export const CUTTER_SIDE = [0, 1, 2];
export const CHOOSER_SIDE = [3, 4, 5];

/** All 20 ways to put exactly three of the six crates in Box X. */
export const MASKS: number[] = Array.from({ length: 64 }, (_, m) => m).filter((m) => maskToIdx(m).length === 3);

export const deal = (): number[] => ALL.map(() => Math.floor(Math.random() * 16));

export const boxMedian = (grades: number[], idx: number[]) => median3(grades[idx[0]], grades[idx[1]], grades[idx[2]]);

/** 0 = tie, 1 = cutter's box wins, 2 = chooser's box wins (same code as the contract). */
export function judge(grades: number[], mask: number, chooserTookX: boolean): 0 | 1 | 2 {
  const xs = maskToIdx(mask);
  const ys = ALL.filter((i) => !xs.includes(i));
  const mx = boxMedian(grades, xs);
  const my = boxMedian(grades, ys);
  const chooser = chooserTookX ? mx : my;
  const cutter = chooserTookX ? my : mx;
  return chooser === cutter ? 0 : cutter > chooser ? 1 : 2;
}

const memo = new Map<string, number>();
/** Expected median of a box when some grades are unknown (uniform 0..15). */
export function expectedMedian(idx: number[], known: Record<number, number>): number {
  const fixed = idx.filter((i) => i in known).map((i) => known[i]).sort((x, y) => x - y);
  if (fixed.length === 3) return median3(fixed[0], fixed[1], fixed[2]);
  const key = fixed.join(",");
  const hit = memo.get(key);
  if (hit !== undefined) return hit;
  let sum = 0;
  let n = 0;
  const rec = (vals: number[]) => {
    if (vals.length === 3) {
      sum += median3(vals[0], vals[1], vals[2]);
      n++;
      return;
    }
    for (let v = 0; v < 16; v++) rec([...vals, v]);
  };
  rec(fixed);
  memo.set(key, sum / n);
  return sum / n;
}

/** Bot as Chooser: it knows crates 3-5 and takes the box with the better expected median. */
export function botChoose(grades: number[], mask: number): boolean {
  const known: Record<number, number> = {};
  for (const i of CHOOSER_SIDE) known[i] = grades[i];
  const xs = maskToIdx(mask);
  const ys = ALL.filter((i) => !xs.includes(i));
  const ex = expectedMedian(xs, known);
  const ey = expectedMedian(ys, known);
  if (ex === ey) return Math.random() < 0.5;
  return ex > ey;
}

/**
 * Bot as Cutter: it knows crates 0-2. For each of the 20 splits it samples the hidden
 * crates, assumes the Chooser takes the box that looks better from the Chooser's side,
 * and keeps the split with the best average result for itself.
 */
export function botCut(grades: number[]): number {
  const mine = CUTTER_SIDE.map((i) => grades[i]);
  let best = MASKS[0];
  let bestScore = -Infinity;
  for (const mask of MASKS) {
    let score = 0;
    const samples = 120;
    for (let s = 0; s < samples; s++) {
      const g = [...mine, ...CHOOSER_SIDE.map(() => Math.floor(Math.random() * 16))];
      const known: Record<number, number> = { 3: g[3], 4: g[4], 5: g[5] };
      const xs = maskToIdx(mask);
      const ys = ALL.filter((i) => !xs.includes(i));
      const takeX = expectedMedian(xs, known) >= expectedMedian(ys, known);
      const o = judge(g, mask, takeX);
      score += o === 1 ? 1 : o === 2 ? -1 : 0;
    }
    score += Math.random() * 4; // a little unpredictability between equal splits
    if (score > bestScore) {
      bestScore = score;
      best = mask;
    }
  }
  return best;
}
