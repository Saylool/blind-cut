import { useState, type DragEvent } from "react";
import { Crate, type CrateState } from "./Crate";
import { idxToMask, isZeroHandle, maskToIdx, median3, Phase } from "../contract/client";
import { roleIn, visibleSlots, type Game, type Role } from "../useGame";

// ---------- shared helpers ----------
export function crateState(i: number, handle: string, role: Role, clear: Record<string, number>): CrateState {
  if (!visibleSlots(role).includes(i)) return { kind: "locked" };
  return handle in clear ? { kind: "open", grade: clear[handle] } : { kind: "mine-sealed" };
}
const zoneOf = (i: number) => (i < 3 ? "cutter" : "chooser") as "cutter" | "chooser";

/** Median range a box can still have, given only the grades this player can see. */
export function boxBounds(idx: number[], known: Record<number, number>) {
  const vals = idx.map((i) => known[i]);
  const seen = vals.filter((v): v is number => v !== undefined).sort((a, b) => b - a);
  const lo = median3(...(vals.map((v) => v ?? 0) as [number, number, number]));
  const hi = median3(...(vals.map((v) => v ?? 15) as [number, number, number]));
  return { seen, sealed: idx.length - seen.length, lo, hi };
}
function BoundLine({ name, idx, known }: { name: string; idx: number[]; known: Record<number, number> }) {
  if (idx.length !== 3) return <div className="bound muted">{name}: pick 3 crates</div>;
  const b = boxBounds(idx, known);
  const exact = b.lo === b.hi;
  return (
    <div className="bound">
      <b>{name}</b> · your grades {b.seen.length ? b.seen.join(", ") : "none"} + {b.sealed} sealed →{" "}
      {exact ? (
        <span className="hl">median is exactly {b.lo}</span>
      ) : (
        <span className="hl">
          median in [{b.lo}, {b.hi}]
        </span>
      )}
    </div>
  );
}
function knownBySlot(g: Game, ri: number, role: Role): Record<number, number> {
  const r = g.rounds[ri];
  const out: Record<number, number> = {};
  if (!r) return out;
  for (const s of visibleSlots(role)) if (r.crates[s] in g.clear) out[s] = g.clear[r.crates[s]];
  return out;
}

// ---------- match header bar ----------
export function MatchBar({ g }: { g: Game }) {
  const m = g.match!;
  const left = m.turnDeadline - g.now;
  const youAreA = g.me.toLowerCase() === m.playerA.toLowerCase();
  const youAreB = g.me.toLowerCase() === m.playerB.toLowerCase();
  const live = m.turnDeadline > 0 && m.phase !== Phase.Completed;
  return (
    <div className="matchbar">
      <div className="mb-cell">
        <div className="mb-label">Match</div>
        <div className="mb-value mono">#{m.id.toString()}</div>
      </div>
      <div className="mb-cell">
        <div className="mb-label">Round</div>
        <div className="mb-value" data-testid="round-label">
          {m.phase === Phase.WaitingForOpponent ? "—" : `${m.roundIndex + 1} of 2`}
        </div>
      </div>
      <div className="mb-cell score">
        <div className={`pl ${youAreA ? "you" : ""}`}>
          <span>Player A{youAreA ? " (you)" : ""}</span>
          <b data-testid="score-a">{m.scoreA}</b>
        </div>
        <div className="vs">:</div>
        <div className={`pl ${youAreB ? "you" : ""}`}>
          <b data-testid="score-b">{m.scoreB}</b>
          <span>Player B{youAreB ? " (you)" : ""}</span>
        </div>
      </div>
      <div className="mb-cell">
        <div className="mb-label">Your role</div>
        <div className={`role-badge role-${g.role}`} data-testid="role-badge">
          {g.role.toUpperCase()}
        </div>
      </div>
      <div className="mb-cell">
        <div className="mb-label">{live ? DEADLINE_LABEL[m.phase as Phase] : "Clock"}</div>
        <div className={`mb-value mono ${live && left < 30 ? "warn" : ""}`} data-testid="deadline">
          {live ? (left > 0 ? fmtClock(left) : "expired") : "—"}
        </div>
      </div>
    </div>
  );
}

// ---------- crate strip (the table) ----------
export function CrateStrip({ g }: { g: Game }) {
  const r = g.round;
  if (!r) return null;
  const mine = visibleSlots(g.role);
  const opened = mine.some((s) => r.crates[s] in g.clear);
  return (
    <section className="table-section">
      <div className="section-head">
        <h2>The table · 6 sealed crates, grades 0–15</h2>
        {g.role !== "observer" && (
          <button className="btn primary" data-testid="inspect" disabled={!!g.busy} onClick={() => g.actions.inspect()}>
            {opened ? "Re-inspect my 3 crates" : "Inspect my 3 crates"} <span className="sub">userDecrypt · 0 gas</span>
          </button>
        )}
      </div>
      <div className="strip">
        <div className="zone zone-cutter">
          <div className="zone-label">
            Crates 0–2 · decryptable by the <b>Cutter</b> only
          </div>
          <div className="zone-row">
            {[0, 1, 2].map((i) => (
              <Crate key={i} index={i} handle={r.crates[i]} zone="cutter" state={crateState(i, r.crates[i], g.role, g.clear)} />
            ))}
          </div>
        </div>
        <div className="zone zone-chooser">
          <div className="zone-label">
            Crates 3–5 · decryptable by the <b>Chooser</b> only
          </div>
          <div className="zone-row">
            {[3, 4, 5].map((i) => (
              <Crate key={i} index={i} handle={r.crates[i]} zone="chooser" state={crateState(i, r.crates[i], g.role, g.clear)} />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

// ---------- cutter: partition builder ----------
type Slot = "X" | "Y" | null;
export function PartitionBuilder({ g }: { g: Game }) {
  const r = g.round!;
  const [assign, setAssign] = useState<Slot[]>([null, null, null, null, null, null]);
  const [over, setOver] = useState<Slot | "pool" | undefined>();
  const xs = assign.flatMap((a, i) => (a === "X" ? [i] : []));
  const ys = assign.flatMap((a, i) => (a === "Y" ? [i] : []));
  // When one box is full the other implicitly takes the rest.
  const finalX = xs.length === 3 ? xs : ys.length === 3 ? [0, 1, 2, 3, 4, 5].filter((i) => !ys.includes(i)) : xs;
  const finalY = xs.length === 3 ? [0, 1, 2, 3, 4, 5].filter((i) => !xs.includes(i)) : ys.length === 3 ? ys : ys;
  const ready = finalX.length === 3 && finalY.length === 3;
  const known = knownBySlot(g, g.roundIndex, g.role);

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
  const crateEl = (i: number, compact = false) => (
    <Crate key={i} index={i} handle={r.crates[i]} zone={zoneOf(i)} compact={compact} draggable state={crateState(i, r.crates[i], g.role, g.clear)} onClick={() => clickCrate(i)} testId={`part-crate-${i}`} />
  );
  const inBox = (i: number) => finalX.includes(i) || finalY.includes(i);
  const mineOpened = visibleSlots(g.role).some((s) => r.crates[s] in g.clear);

  return (
    <section className="action cutter-action">
      <div className="section-head">
        <h2>
          You are the <span className="amber">Cutter</span> · split the 6 crates into two boxes of 3
        </h2>
        <button className="btn primary" data-testid="inspect" disabled={!!g.busy} onClick={() => g.actions.inspect()}>
          {mineOpened ? "Re-inspect my 3 crates" : "Inspect my 3 crates"} <span className="sub">userDecrypt · 0 gas</span>
        </button>
        <div className="hint">
          Drag crates from the table into a box, or click to fill Box X then Box Y. The Chooser takes one box, you keep the other. Higher median wins.
        </div>
      </div>
      <div className={`strip part-table ${over === "pool" ? "over" : ""}`} {...dz("pool")}>
        {(["cutter", "chooser"] as const).map((zone) => (
          <div key={zone} className={`zone zone-${zone}`}>
            <div className="zone-label">
              Crates {zone === "cutter" ? "0–2 · only you (Cutter) can decrypt" : "3–5 · only the Chooser can decrypt"}
            </div>
            <div className="zone-row">
              {(zone === "cutter" ? [0, 1, 2] : [3, 4, 5]).map((i) =>
                inBox(i) ? (
                  <div key={`slot-${i}`} className="ghost-slot">
                    #{i}
                    <small>in Box {finalX.includes(i) ? "X" : "Y"}</small>
                  </div>
                ) : (
                  crateEl(i, true)
                ),
              )}
            </div>
          </div>
        ))}
      </div>
      <div className="boxes">
        {(["X", "Y"] as const).map((box) => (
          <div key={box} className={`box box-${box} ${over === box ? "over" : ""}`} data-testid={`box-${box}`} {...dz(box)}>
            <div className="box-title">
              Box {box} <span className="pill">{(box === "X" ? finalX : finalY).length}/3</span>
            </div>
            <div className="box-row">{(box === "X" ? finalX : finalY).map((i) => crateEl(i, true))}</div>
            <BoundLine name={`Box ${box}`} idx={box === "X" ? finalX : finalY} known={known} />
          </div>
        ))}
      </div>
      <div className="cta-row">
        <div className="mask mono">boxXMask = 0b{idxToMask(finalX).toString(2).padStart(6, "0")} ({ready ? idxToMask(finalX) : "—"})</div>
        <button className="btn amber big" data-testid="lock-split" disabled={!ready || !!g.busy} onClick={() => g.actions.submitSplit(idxToMask(finalX))}>
          Lock partition <span className="sub">submitSplit · plain Solidity, 0 HCU</span>
        </button>
      </div>
    </section>
  );
}

// ---------- chooser: pick a box ----------
export function ChoosePanel({ g }: { g: Game }) {
  const r = g.round!;
  const xs = maskToIdx(r.boxXMask);
  const ys = [0, 1, 2, 3, 4, 5].filter((i) => !xs.includes(i));
  const known = knownBySlot(g, g.roundIndex, g.role);
  return (
    <section className="action chooser-action">
      <div className="section-head">
        <h2>
          You are the <span className="cyan">Chooser</span> · take Box X or Box Y
        </h2>
        <div className="hint">You see your three grades; the Cutter's three stay sealed. The contract compares medians under encryption.</div>
      </div>
      <div className="boxes">
        {(["X", "Y"] as const).map((box) => {
          const idx = box === "X" ? xs : ys;
          return (
            <div key={box} className={`box box-${box}`}>
              <div className="box-title">Box {box}</div>
              <div className="box-row">
                {idx.map((i) => (
                  <Crate key={i} index={i} handle={r.crates[i]} zone={zoneOf(i)} compact state={crateState(i, r.crates[i], g.role, g.clear)} />
                ))}
              </div>
              <BoundLine name={`Box ${box}`} idx={idx} known={known} />
              <button className="btn cyan big" data-testid={`take-${box}`} disabled={!!g.busy} onClick={() => g.actions.chooseLot(box === "X")}>
                Take Box {box} <span className="sub">chooseLot · 2× homomorphic median-of-3</span>
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function SplitPreview({ g, ri }: { g: Game; ri: number }) {
  const r = g.rounds[ri];
  if (!r || r.boxXMask === 0) return null;
  const xs = maskToIdx(r.boxXMask);
  const ys = [0, 1, 2, 3, 4, 5].filter((i) => !xs.includes(i));
  const role: Role = g.match ? roleIn(g.match, ri, g.me) : "observer";
  const picked = r.finalized || g.match!.phase >= Phase.Resolving || ri < g.roundIndex ? (r.chooserPickedBoxX ? "X" : "Y") : null;
  return (
    <div className="boxes small">
      {(["X", "Y"] as const).map((box) => (
        <div key={box} className={`box box-${box} ${picked === box ? "picked" : ""}`}>
          <div className="box-title">
            Box {box} {picked && <span className="pill">{picked === box ? "Chooser's box" : "Cutter's box"}</span>}
          </div>
          <div className="box-row">
            {(box === "X" ? xs : ys).map((i) => (
              <Crate key={i} index={i} handle={r.crates[i]} zone={zoneOf(i)} compact state={crateState(i, r.crates[i], role, g.clear)} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------- deadlines & timeouts ----------
export const fmtClock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.max(0, sec) % 60).padStart(2, "0")}`;
export const DEADLINE_LABEL: Record<Phase, string> = {
  [Phase.WaitingForOpponent]: "Join window",
  [Phase.SplitPending]: "Cutter's clock",
  [Phase.ChoosePending]: "Chooser's clock",
  [Phase.Resolving]: "Proof window",
  [Phase.BetweenRounds]: "Round 2 start",
  [Phase.Completed]: "Clock",
};

/** What claimTimeout would do for this wallet right now, or null if it can't claim. */
export function timeoutClaim(g: Game): { title: string; detail: string; cta: string } | null {
  const m = g.match;
  if (!m || m.phase === Phase.Completed || m.turnDeadline === 0 || g.now <= m.turnDeadline) return null;
  const me = g.me.toLowerCase();
  const isPlayer = me === m.playerA.toLowerCase() || me === m.playerB.toLowerCase();
  switch (m.phase) {
    case Phase.WaitingForOpponent:
      return isPlayer ? { title: "Nobody joined in time", detail: "The join window has closed. Close the lobby; no crates were ever dealt.", cta: "Close expired lobby" } : null;
    case Phase.SplitPending:
      return me === m.chooser.toLowerCase() ? { title: "The Cutter ran out of time", detail: "Claim the round: you get the point and no crate is decrypted.", cta: "Claim the round (+1)" } : null;
    case Phase.ChoosePending:
      return me === m.cutter.toLowerCase() ? { title: "The Chooser ran out of time", detail: "Claim the round: you get the point and no crate is decrypted.", cta: "Claim the round (+1)" } : null;
    case Phase.Resolving:
      return isPlayer ? { title: "Proof window expired", detail: "Nobody settled the public outcome in time. Close the match; this round awards no point.", cta: "Close expired match" } : null;
    case Phase.BetweenRounds:
      return isPlayer ? { title: "Round 2 was not started in time", detail: "Close the match with the current score; no new crates are dealt.", cta: "Close expired match" } : null;
    default:
      return null;
  }
}

export function TimeoutBar({ g }: { g: Game }) {
  const m = g.match;
  if (!m || m.phase === Phase.Completed || m.turnDeadline === 0) return null;
  const claim = timeoutClaim(g);
  if (claim)
    return (
      <div className="timeout-bar" data-testid="timeout-bar">
        <div>
          <b>{claim.title}</b>
          <div className="hint">{claim.detail}</div>
        </div>
        <button className="btn danger big" data-testid="claim-timeout" disabled={!!g.busy} onClick={g.actions.claimTimeout}>
          {claim.cta} <span className="sub">claimTimeout</span>
        </button>
      </div>
    );
  if (g.now > m.turnDeadline)
    return (
      <div className="timeout-bar passive" data-testid="timeout-bar">
        <b>{DEADLINE_LABEL[m.phase as Phase]} expired.</b> <span className="hint">The other player can now claim the timeout; late moves revert with TurnExpired.</span>
      </div>
    );
  return null;
}

// ---------- waiting / resolving ----------
export function WaitPanel({ g }: { g: Game }) {
  const m = g.match!;
  const waitingOn = m.phase === Phase.SplitPending ? "the Cutter to split the crates" : "the Chooser to pick a box";
  return (
    <section className="action wait">
      <div className="spinner" />
      <div>
        <h2>Waiting for {waitingOn}</h2>
        <div className="hint">
          {m.phase === Phase.SplitPending
            ? "Inspect your three crates meanwhile: you'll need your grades when you choose."
            : "Your split is locked on-chain. Only the crate indices of each box are public."}
        </div>
        {m.phase === Phase.ChoosePending && <SplitPreview g={g} ri={g.roundIndex} />}
      </div>
    </section>
  );
}

export function ResolvingPanel({ g }: { g: Game }) {
  const r = g.round!;
  const proof = g.proofs[g.roundIndex];
  const settling = g.busy?.startsWith("Finalize");
  const steps = [
    { t: "Homomorphic medians computed", d: "chooseLot ran 2× median-of-3 sorting networks (FHE.gt / FHE.select) and stored one encrypted outcome code.", done: !isZeroHandle(r.outcomeHandle) },
    { t: "Relayer / KMS public proof", d: "publicDecrypt on the outcome handle only. The 6 crates are never publicly decryptable.", done: !!proof },
    { t: "On-chain settlement", d: "finalizeRound → FHE.checkSignatures bound to the stored handle.", done: r.finalized },
  ];
  return (
    <section className="action resolving">
      <div className="section-head">
        <h2>Resolving round {g.roundIndex + 1}</h2>
        <button className="btn primary" data-testid="finalize" disabled={!!g.busy} onClick={() => g.actions.finalize(g.roundIndex)}>
          {settling ? "Settling…" : "Finalize round"} <span className="sub">permissionless</span>
        </button>
      </div>
      <ol className="tracker">
        {steps.map((s, i) => (
          <li key={i} className={s.done ? "done" : settling || i === 0 ? "active" : ""}>
            <span className="dot">{s.done ? "✓" : i + 1}</span>
            <div>
              <b>{s.t}</b>
              <div className="hint">{s.d}</div>
            </div>
          </li>
        ))}
      </ol>
      <SplitPreview g={g} ri={g.roundIndex} />
    </section>
  );
}
