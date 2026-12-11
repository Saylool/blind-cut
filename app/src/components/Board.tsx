// Presentational pieces of the table, shared by the on-chain game and practice mode.
import { useEffect, useState, type DragEvent, type ReactNode } from "react";
import { stampSound } from "../sfx";
import { Crate, type CrateState } from "./Crate";
import { idxToMask, maskToIdx, median3 } from "../contract/client";

export type CrateInfo = { state: CrateState; handle?: string; caption?: string };
export type CrateFor = (i: number) => CrateInfo;
export const zoneOf = (i: number) => (i < 3 ? "cutter" : "chooser") as "cutter" | "chooser";
const ALL = [0, 1, 2, 3, 4, 5];

/** A rubber-stamp impression. Animates in once when mounted. */
export function Stamp({ children, sub, tone = "red", testId, size = "md", tilt = -4, sound }: { children: ReactNode; sub?: ReactNode; tone?: "red" | "blue" | "ink"; testId?: string; size?: "sm" | "md" | "lg"; tilt?: number; sound?: boolean }) {
  useEffect(() => {
    if (!sound) return;
    const t = setTimeout(stampSound, 180); // lands with the animation
    return () => clearTimeout(t);
  }, [sound]);
  return (
    <div className={`stamp tone-${tone} size-${size}`} style={{ ["--tilt" as string]: `${tilt}deg` }} data-testid={testId}>
      <span className="stamp-main">{children}</span>
      {sub && <small className="stamp-sub">{sub}</small>}
    </div>
  );
}

/** Median range a box can still have, given only the grades this player can see. */
export function boxBounds(idx: number[], known: Record<number, number>) {
  const vals = idx.map((i) => known[i]);
  const seen = vals.filter((v): v is number => v !== undefined).sort((a, b) => b - a);
  const lo = median3(...(vals.map((v) => v ?? 0) as [number, number, number]));
  const hi = median3(...(vals.map((v) => v ?? 15) as [number, number, number]));
  return { seen, sealed: idx.length - seen.length, lo, hi };
}

export function BoundLine({ idx, known }: { idx: number[]; known: Record<number, number> }) {
  if (idx.length !== 3) return <div className="bound muted">{3 - idx.length} more to fill</div>;
  const b = boxBounds(idx, known);
  return (
    <div className="bound">
      {b.seen.length ? <>you see {b.seen.join(", ")}</> : <>you see nothing</>}
      {b.sealed > 0 && <> · {b.sealed} sealed</>} ·{" "}
      <b>{b.lo === b.hi ? `middle grade is ${b.lo}` : `middle grade ${b.lo}–${b.hi}`}</b>
    </div>
  );
}

export const knownFrom = (crateFor: CrateFor) => {
  const out: Record<number, number> = {};
  for (const i of ALL) {
    const s = crateFor(i).state;
    if (s.kind === "open") out[i] = s.grade;
  }
  return out;
};

/** The six crates on the table, split by who may look inside. */
export function TableSides({ crateFor, onCrate, highlight }: { crateFor: CrateFor; onCrate?: (i: number) => void; highlight?: "cutter" | "chooser" }) {
  return (
    <div className="sides">
      {(["cutter", "chooser"] as const).map((zone) => (
        <div key={zone} className={`side side-${zone} ${highlight === zone ? "hl" : ""}`}>
          <div className="chalk-label">{zone === "cutter" ? "Cutter's side · only the Cutter may look" : "Chooser's side · only the Chooser may look"}</div>
          <div className="side-row">
            {(zone === "cutter" ? [0, 1, 2] : [3, 4, 5]).map((i) => {
              const c = crateFor(i);
              const canOpen = onCrate && c.state.kind === "mine-sealed";
              return <Crate key={i} index={i} zone={zone} state={c.state} handle={c.handle} caption={c.caption} onClick={canOpen ? () => onCrate(i) : undefined} />;
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Two pallets showing a locked split, optionally with the Chooser's pick and a stamp. */
export function BoxesView({ mask, crateFor, picked, winner, stamp, small }: { mask: number; crateFor: CrateFor; picked?: "X" | "Y" | null; winner?: "X" | "Y" | null; stamp?: ReactNode; small?: boolean }) {
  const xs = maskToIdx(mask);
  const ys = ALL.filter((i) => !xs.includes(i));
  return (
    <div className={`pallets ${small ? "small" : ""}`}>
      {(["X", "Y"] as const).map((box) => (
        <div key={box} className={`pallet box-${box} ${winner === box ? "winner" : winner ? "loser" : ""}`}>
          <div className="pallet-title">
            Box {box}
            {picked && <span className="pallet-owner">{picked === box ? "Chooser took it" : "Cutter kept it"}</span>}
            {winner === box && (
              <span className="pallet-win">
                <Stamp tone="ink" size="sm" tilt={3}>
                  WINNER
                </Stamp>
              </span>
            )}
          </div>
          <div className="pallet-row">
            {(box === "X" ? xs : ys).map((i) => {
              const c = crateFor(i);
              return <Crate key={i} index={i} zone={zoneOf(i)} compact state={c.state} caption={c.caption} />;
            })}
          </div>
        </div>
      ))}
      {stamp && <div className="pallets-stamp">{stamp}</div>}
    </div>
  );
}

type Slot = "X" | "Y" | null;

/** The Cutter's move: drag or click crates onto Box X and Box Y, then lock the split. */
export function SplitBoard({ crateFor, onLock, disabled, lockSub, aside }: { crateFor: CrateFor; onLock: (mask: number) => void; disabled?: boolean; lockSub?: string; aside?: ReactNode }) {
  const [assign, setAssign] = useState<Slot[]>([null, null, null, null, null, null]);
  const [over, setOver] = useState<Slot | "pool" | undefined>();
  const xs = assign.flatMap((a, i) => (a === "X" ? [i] : []));
  const ys = assign.flatMap((a, i) => (a === "Y" ? [i] : []));
  // When one box is full the other implicitly takes the rest.
  const finalX = xs.length === 3 ? xs : ys.length === 3 ? ALL.filter((i) => !ys.includes(i)) : xs;
  const finalY = xs.length === 3 ? ALL.filter((i) => !xs.includes(i)) : ys.length === 3 ? ys : ys;
  const ready = finalX.length === 3 && finalY.length === 3;
  const known = knownFrom(crateFor);

  const put = (i: number, s: Slot) =>
    setAssign((prev) => {
      const next = prev.slice();
      if (s && next.filter((a, j) => a === s && j !== i).length >= 3) return prev;
      next[i] = s;
      return next;
    });
  const clickCrate = (i: number) => {
    if (assign[i]) return put(i, null);
    put(i, xs.length < 3 ? "X" : ys.length < 3 ? "Y" : null);
  };
  const drop = (s: Slot) => (e: DragEvent) => {
    e.preventDefault();
    setOver(undefined);
    const i = Number(e.dataTransfer.getData("text/crate"));
    if (!Number.isNaN(i)) put(i, s);
  };
  const dz = (s: Slot | "pool") => ({
    onDragOver: (e: DragEvent) => {
      e.preventDefault();
      setOver(s);
    },
    onDragLeave: () => setOver(undefined),
    onDrop: drop(s === "pool" ? null : s),
  });
  const crateEl = (i: number) => {
    const c = crateFor(i);
    return <Crate key={i} index={i} zone={zoneOf(i)} compact draggable state={c.state} caption={c.caption} onClick={() => clickCrate(i)} testId={`part-crate-${i}`} />;
  };
  const inBox = (i: number) => finalX.includes(i) || finalY.includes(i);

  return (
    <div className="splitboard">
      <div className={`pool ${over === "pool" ? "over" : ""}`} {...dz("pool")}>
        {(["cutter", "chooser"] as const).map((zone) => (
          <div key={zone} className={`side side-${zone}`}>
            <div className="chalk-label">{zone === "cutter" ? "Your side · you looked inside" : "Chooser's side · sealed to you"}</div>
            <div className="side-row">
              {(zone === "cutter" ? [0, 1, 2] : [3, 4, 5]).map((i) =>
                inBox(i) ? (
                  <div key={`slot-${i}`} className="chalk-outline">
                    <span>{i}</span>
                    <small>on Box {finalX.includes(i) ? "X" : "Y"}</small>
                  </div>
                ) : (
                  crateEl(i)
                ),
              )}
            </div>
          </div>
        ))}
      </div>
      <div className="pallets">
        {(["X", "Y"] as const).map((box) => {
          const idx = box === "X" ? finalX : finalY;
          return (
            <div key={box} className={`pallet drop box-${box} ${over === box ? "over" : ""}`} data-testid={`box-${box}`} {...dz(box)}>
              <div className="pallet-title">
                Box {box} <span className="pallet-count">{idx.length} of 3</span>
              </div>
              <div className="pallet-row">
                {idx.map((i) => crateEl(i))}
                {Array.from({ length: 3 - idx.length }, (_, k) => (
                  <div key={`e${k}`} className="chalk-outline empty" />
                ))}
              </div>
              <BoundLine idx={idx} known={known} />
            </div>
          );
        })}
      </div>
      <div className="cta-row">
        {aside}
        <button className="btn cut big" data-testid="lock-split" disabled={!ready || disabled} onClick={() => onLock(idxToMask(finalX))}>
          Lock the split {lockSub && <span className="sub">{lockSub}</span>}
        </button>
      </div>
    </div>
  );
}

/** The Chooser's move: take Box X or Box Y. */
export function ChooseBoard({ mask, crateFor, onTake, disabled, takeSub }: { mask: number; crateFor: CrateFor; onTake: (x: boolean) => void; disabled?: boolean; takeSub?: string }) {
  const xs = maskToIdx(mask);
  const ys = ALL.filter((i) => !xs.includes(i));
  const known = knownFrom(crateFor);
  return (
    <div className="pallets choose">
      {(["X", "Y"] as const).map((box) => {
        const idx = box === "X" ? xs : ys;
        return (
          <div key={box} className={`pallet box-${box}`}>
            <div className="pallet-title">Box {box}</div>
            <div className="pallet-row">
              {idx.map((i) => {
                const c = crateFor(i);
                return <Crate key={i} index={i} zone={zoneOf(i)} state={c.state} caption={c.caption} />;
              })}
            </div>
            <BoundLine idx={idx} known={known} />
            <button className="btn choose big" data-testid={`take-${box}`} disabled={disabled} onClick={() => onTake(box === "X")}>
              Take Box {box} {takeSub && <span className="sub">{takeSub}</span>}
            </button>
          </div>
        );
      })}
    </div>
  );
}
