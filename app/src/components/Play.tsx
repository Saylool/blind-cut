import type { ReactNode } from "react";
import type { CrateState } from "./Crate";
import { BoxesView, ChooseBoard, SplitBoard, Stamp, TableSides, type CrateFor } from "./Board";
import { isZeroHandle, Phase } from "../contract/client";
import { roleIn, visibleSlots, type Game, type Role } from "../useGame";

// ---------- shared helpers ----------
export function crateState(i: number, handle: string, role: Role, clear: Record<string, number>): CrateState {
  if (!visibleSlots(role).includes(i)) return { kind: "locked" };
  return handle in clear ? { kind: "open", grade: clear[handle] } : { kind: "mine-sealed" };
}
export function chainCrates(g: Game, ri: number = g.roundIndex): CrateFor {
  const r = g.rounds[ri];
  const role: Role = g.match ? roleIn(g.match, ri, g.me) : "observer";
  return (i) => ({ state: r ? crateState(i, r.crates[i], role, g.clear) : { kind: "locked" }, handle: r?.crates[i] });
}

// ---------- scoreboard (chalk on the table edge) ----------
export function Scoreboard({ left, a, b, role, clock, practice }: { left: ReactNode; a: { name: string; score: number; you: boolean }; b: { name: string; score: number; you: boolean }; role: Role; clock?: ReactNode; practice?: boolean }) {
  return (
    <div className={`scoreboard ${practice ? "sb-practice" : ""}`}>
      <div className="sb-left">{left}</div>
      <div className="sb-score">
        <div className={`sb-player ${a.you ? "you" : ""}`}>
          <span>{a.name}</span>
          <b data-testid="score-a">{a.score}</b>
        </div>
        <div className="sb-colon">:</div>
        <div className={`sb-player right ${b.you ? "you" : ""}`}>
          <b data-testid="score-b">{b.score}</b>
          <span>{b.name}</span>
        </div>
      </div>
      <div className="sb-right">
        <div className="sb-role">
          <small>you are the</small>
          <div className={`role-badge role-${role}`} data-testid="role-badge">
            {role.toUpperCase()}
          </div>
        </div>
        {clock}
      </div>
    </div>
  );
}

export function MatchBar({ g }: { g: Game }) {
  const m = g.match!;
  const left = m.turnDeadline - g.now;
  const youAreA = g.me.toLowerCase() === m.playerA.toLowerCase();
  const youAreB = g.me.toLowerCase() === m.playerB.toLowerCase();
  const live = m.turnDeadline > 0 && m.phase !== Phase.Completed;
  return (
    <Scoreboard
      left={
        <>
          <div className="sb-line">Table {m.id.toString()}</div>
          <div className="sb-big" data-testid="round-label">
            {m.phase === Phase.WaitingForOpponent ? "—" : `${m.roundIndex + 1} of 2`}
          </div>
          <div className="sb-line">rounds</div>
        </>
      }
      a={{ name: `Player A${youAreA ? " (you)" : ""}`, score: m.scoreA, you: youAreA }}
      b={{ name: `Player B${youAreB ? " (you)" : ""}`, score: m.scoreB, you: youAreB }}
      role={g.role}
      clock={
        <div className="sb-clock">
          <small>{live ? DEADLINE_LABEL[m.phase as Phase] : "clock"}</small>
          <b className={live && left < 30 ? "warn" : ""} data-testid="deadline">
            {live ? (left > 0 ? fmtClock(left) : "time up") : "—"}
          </b>
        </div>
      }
    />
  );
}

// ---------- the table ----------
export function CrateStrip({ g }: { g: Game }) {
  const r = g.round;
  if (!r) return null;
  const mine = visibleSlots(g.role);
  const opened = mine.some((s) => r.crates[s] in g.clear);
  return (
    <section className="table-section">
      <div className="section-head">
        <h2>{g.role === "observer" ? "You are watching. Every crate is sealed to you." : opened ? "Your three lids are off. Nobody else sees these grades." : "Six sealed crates. Three of them are yours to open."}</h2>
        {g.role !== "observer" && (
          <button className="btn" data-testid="inspect" disabled={!!g.busy} onClick={() => g.actions.inspect()}>
            {opened ? "Look again" : "Lift my lids"} <span className="sub">private · no transaction</span>
          </button>
        )}
      </div>
      <TableSides crateFor={chainCrates(g)} onCrate={g.busy ? undefined : () => g.actions.inspect()} highlight={g.role === "cutter" ? "cutter" : g.role === "chooser" ? "chooser" : undefined} />
    </section>
  );
}

// ---------- cutter: split ----------
export function PartitionBuilder({ g }: { g: Game }) {
  const r = g.round!;
  const mineOpened = visibleSlots(g.role).some((s) => r.crates[s] in g.clear);
  return (
    <section className="action cutter-action">
      <div className="section-head">
        <h2>You cut. Split all six crates into two boxes of three.</h2>
        <button className="btn" data-testid="inspect" disabled={!!g.busy} onClick={() => g.actions.inspect()}>
          {mineOpened ? "Look again" : "Lift my lids"} <span className="sub">private · no transaction</span>
        </button>
        <div className="hint">Drag crates onto a box, or click them to fill Box X and then Box Y. The Chooser takes one box and you keep the other. The higher middle grade wins.</div>
      </div>
      <SplitBoard crateFor={chainCrates(g)} disabled={!!g.busy} onLock={(mask) => g.actions.submitSplit(mask)} lockSub="public move" />
    </section>
  );
}

// ---------- chooser: pick a box ----------
export function ChoosePanel({ g }: { g: Game }) {
  const r = g.round!;
  const opened = visibleSlots(g.role).some((s) => r.crates[s] in g.clear);
  return (
    <section className="action chooser-action">
      <div className="section-head">
        <h2>You choose. Take Box X or Box Y.</h2>
        <button className="btn" data-testid="inspect" disabled={!!g.busy} onClick={() => g.actions.inspect()}>
          {opened ? "Look again" : "Lift my lids"} <span className="sub">private · no transaction</span>
        </button>
        <div className="hint">You can read your three grades. The Cutter's three stay sealed to you. The contract compares the two middle grades without opening them.</div>
      </div>
      <ChooseBoard mask={r.boxXMask} crateFor={chainCrates(g)} disabled={!!g.busy} onTake={(x) => g.actions.chooseLot(x)} />
    </section>
  );
}

export function SplitPreview({ g, ri, stamp }: { g: Game; ri: number; stamp?: ReactNode }) {
  const r = g.rounds[ri];
  if (!r || r.boxXMask === 0) return null;
  const picked = r.finalized || g.match!.phase >= Phase.Resolving || ri < g.roundIndex ? (r.chooserPickedBoxX ? "X" : "Y") : null;
  // Once a round is scored, highlight the box that won (outcome 1 = Cutter's box, 2 = Chooser's box).
  const other = picked === "X" ? "Y" : "X";
  const winner = picked && r.finalized && !r.timedOut && r.clearOutcome !== 0 ? (r.clearOutcome === 2 ? picked : other) : null;
  return <BoxesView mask={r.boxXMask} crateFor={chainCrates(g, ri)} picked={picked} winner={winner} stamp={stamp} small />;
}

// ---------- deadlines & timeouts ----------
export const fmtClock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.max(0, sec) % 60).padStart(2, "0")}`;
export const DEADLINE_LABEL: Record<Phase, string> = {
  [Phase.WaitingForOpponent]: "join window",
  [Phase.SplitPending]: "Cutter's clock",
  [Phase.ChoosePending]: "Chooser's clock",
  [Phase.Resolving]: "settling window",
  [Phase.BetweenRounds]: "round 2 starts within",
  [Phase.Completed]: "clock",
};

/** What claimTimeout would do for this wallet right now, or null if it can't claim. */
export function timeoutClaim(g: Game): { title: string; detail: string; cta: string } | null {
  const m = g.match;
  if (!m || m.phase === Phase.Completed || m.turnDeadline === 0 || g.now <= m.turnDeadline) return null;
  const me = g.me.toLowerCase();
  const isPlayer = me === m.playerA.toLowerCase() || me === m.playerB.toLowerCase();
  switch (m.phase) {
    case Phase.WaitingForOpponent:
      return isPlayer ? { title: "Nobody sat down in time", detail: "The join window has closed. Close the table; no crates were ever dealt.", cta: "Close the table" } : null;
    case Phase.SplitPending:
      return me === m.chooser.toLowerCase() ? { title: "The Cutter ran out of time", detail: "Claim the round: you get the point and no crate is opened.", cta: "Claim the round (+1)" } : null;
    case Phase.ChoosePending:
      return me === m.cutter.toLowerCase() ? { title: "The Chooser ran out of time", detail: "Claim the round: you get the point and no crate is opened.", cta: "Claim the round (+1)" } : null;
    case Phase.Resolving:
      return isPlayer ? { title: "Nobody settled the round in time", detail: "Close the match. This round awards no point.", cta: "Close the match" } : null;
    case Phase.BetweenRounds:
      return isPlayer ? { title: "Round 2 was not dealt in time", detail: "Close the match with the current score. No new crates are dealt.", cta: "Close the match" } : null;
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
      <div className="slip timeout-bar" data-testid="timeout-bar">
        <div>
          <b>{claim.title}</b>
          <div className="hint">{claim.detail}</div>
        </div>
        <button className="btn cut" data-testid="claim-timeout" disabled={!!g.busy} onClick={g.actions.claimTimeout}>
          {claim.cta}
        </button>
      </div>
    );
  if (g.now > m.turnDeadline)
    return (
      <div className="slip timeout-bar passive" data-testid="timeout-bar">
        <b>The {DEADLINE_LABEL[m.phase as Phase]} has run out.</b> <span className="hint">The other player can now claim the timeout. A late move is refused by the contract.</span>
      </div>
    );
  return null;
}

// ---------- waiting / resolving ----------
export function WaitPanel({ g }: { g: Game }) {
  const m = g.match!;
  const splitting = m.phase === Phase.SplitPending;
  return (
    <section className="action wait">
      <div className="wait-note">
        <span className="pencil-dots" aria-hidden />
        <h2>{splitting ? "The Cutter is splitting the crates." : "The Chooser is weighing the two boxes."}</h2>
        <div className="hint">{splitting ? "Lift your own lids meanwhile. You will want your grades when you choose." : "Your split is on the table for everyone to see. The grades inside are not."}</div>
      </div>
      {!splitting && <SplitPreview g={g} ri={g.roundIndex} stamp={<Stamp tone="red" size="sm" sound>SPLIT LOCKED</Stamp>} />}
    </section>
  );
}

export function ResolvingPanel({ g }: { g: Game }) {
  const r = g.round!;
  const proof = g.proofs[g.roundIndex];
  const settling = g.busy?.startsWith("Finalizing");
  const steps = [
    { t: "Both middle grades compared, still sealed", done: !isZeroHandle(r.outcomeHandle) },
    { t: "Only the result opened, with a signed proof", done: !!proof },
    { t: "Proof checked by the contract, point recorded", done: r.finalized },
  ];
  return (
    <section className="action resolving">
      <div className="resolve-note paper">
        <h2>Settling round {g.roundIndex + 1}</h2>
        <ul className="checklist">
          {steps.map((s, i) => (
            <li key={i} className={s.done ? "done" : settling ? "active" : ""}>
              <svg viewBox="0 0 20 20" aria-hidden>
                <rect x="2" y="3" width="15" height="15" className="box" />
                {s.done && <path d="M5 10 l4 5 l9 -13" className="tick" />}
              </svg>
              {s.t}
            </li>
          ))}
        </ul>
        <button className="btn" data-testid="finalize" disabled={!!g.busy} onClick={() => g.actions.finalize(g.roundIndex)}>
          {settling ? "Settling…" : "Settle the round"} <span className="sub">anyone may do this</span>
        </button>
      </div>
      <SplitPreview g={g} ri={g.roundIndex} />
    </section>
  );
}
