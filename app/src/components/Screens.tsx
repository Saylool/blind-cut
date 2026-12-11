import { useState } from "react";
import { addressUrl, config, txUrl } from "../config";
import { isZeroHandle, maskToIdx, median3, Phase, PHASE_LABEL } from "../contract/client";
import { roleIn, visibleSlots, type Game } from "../useGame";
import { handlePrefix, shortHandle } from "./Crate";
import { fmtClock, SplitPreview, TimeoutBar } from "./Play";

export const shortAddr = (a: string) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "—");

// ---------- header ----------
export function Header({ g, inspectorOpen, toggleInspector }: { g: Game; inspectorOpen: boolean; toggleInspector: () => void }) {
  return (
    <header className="topbar">
      <div className="brand">
        <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden>
          <rect x="2" y="7" width="13" height="18" rx="2" fill="#f5a524" />
          <rect x="17" y="7" width="13" height="18" rx="2" fill="#22d3ee" />
          <path d="M16 3v26" stroke="#e2e8f0" strokeWidth="2" strokeDasharray="3 2" />
        </svg>
        <span>BLIND CUT</span>
        <small>confidential cut-and-choose · Zama FHEVM</small>
      </div>
      <div className="top-right">
        <span className={`pill net-${config.mode}`} data-testid="net-pill">
          {config.mode === "local" ? "Local FHEVM mock · chain 31337" : "Sepolia testnet"}
        </span>
        {g.contractAddress && (
          <span className="pill mono" title={g.contractAddress}>
            BlindCut {shortAddr(g.contractAddress)}
          </span>
        )}
        {g.session ? (
          <span className="pill wallet mono" data-testid="wallet">
            {config.mode === "local" ? `dev #${config.localAccount} · ` : ""}
            {shortAddr(g.me)}
          </span>
        ) : (
          <button className="btn primary" onClick={g.actions.doConnect}>
            Connect wallet
          </button>
        )}
        <button className={`btn ghost ${inspectorOpen ? "on" : ""}`} data-testid="toggle-inspector" onClick={toggleInspector}>
          On-chain view vs your view
        </button>
      </div>
    </header>
  );
}

// ---------- lobby ----------
export function Lobby({ g }: { g: Game }) {
  const [joinId, setJoinId] = useState("");
  const ready = !!g.session && !!g.contractAddress;
  return (
    <div className="lobby">
      <section className="hero">
        <h1>
          Six sealed crates. You see three. <span className="amber">I cut</span>, <span className="cyan">you choose</span>.
        </h1>
        <p className="lead">
          Every crate holds an encrypted grade 0–15 dealt on-chain. The Cutter can decrypt only crates 0–2, the Chooser only crates 3–5. The Cutter
          splits all six into two boxes of three, the Chooser takes one. The contract compares the two <b>medians</b> under FHE and reveals only who won —
          never a single crate. Then roles swap for round 2.
        </p>
        <div className="steps">
          <div className="step">
            <div className="step-n">1</div>
            <div className="step-art">
              <span className="mini a" />
              <span className="mini a" />
              <span className="mini a" />
              <span className="mini c" />
              <span className="mini c" />
              <span className="mini c" />
            </div>
            <b>Deal 3 + 3 eyes</b>
            <span>FHE.randEuint8 × 6, ACL splits who can decrypt what</span>
          </div>
          <div className="arrow">→</div>
          <div className="step">
            <div className="step-n">2</div>
            <div className="step-art">
              <span className="boxart">
                <span className="mini a" />
                <span className="mini c" />
                <span className="mini a" />
              </span>
              <span className="boxart">
                <span className="mini c" />
                <span className="mini a" />
                <span className="mini c" />
              </span>
            </div>
            <b>Cutter splits 3 + 3</b>
            <span>a public 6-bit mask, values stay sealed</span>
          </div>
          <div className="arrow">→</div>
          <div className="step">
            <div className="step-n">3</div>
            <div className="step-art big-glyph">med(X) ? med(Y)</div>
            <b>Chooser picks · blind median wins</b>
            <span>only a 2-bit winner code is publicly decrypted</span>
          </div>
        </div>
      </section>
      {!g.contractAddress && (
        <div className="notice">
          No BlindCut contract address configured. Set <code>VITE_CONTRACT_ADDRESS</code>, add <code>?contract=0x…</code>, or run{" "}
          <code>npm run deploy:local</code> in local mode.
        </div>
      )}
      <div className="cards">
        <div className="card">
          <h3>Create new match</h3>
          <p>You become Player A and cut first. Share the match ID or link with your opponent.</p>
          <button className="btn amber big" data-testid="create-match" disabled={!ready || !!g.busy} onClick={g.actions.createMatch}>
            Create match <span className="sub">createMatch</span>
          </button>
        </div>
        <div className="card">
          <h3>Join match</h3>
          <p>Joining deals round 1: six encrypted crates are drawn on-chain in your join transaction.</p>
          <div className="join-row">
            <input data-testid="join-id" placeholder="Match ID" value={joinId} onChange={(e) => setJoinId(e.target.value.replace(/\D/g, ""))} />
            <button className="btn cyan big" data-testid="join-match" disabled={!ready || !joinId || !!g.busy} onClick={() => g.actions.joinMatch(BigInt(joinId))}>
              Join &amp; deal <span className="sub">joinAndDeal</span>
            </button>
          </div>
          {g.nextMatchId !== null && g.nextMatchId > 1n && (
            <button className="btn link" data-testid="latest-match" onClick={() => setJoinId((g.nextMatchId! - 1n).toString())}>
              latest match on this contract: #{(g.nextMatchId - 1n).toString()} — fill in
            </button>
          )}
          <button className="btn link" disabled={!joinId} onClick={() => g.actions.openMatch(BigInt(joinId))}>
            or just watch match #{joinId || "…"}
          </button>
        </div>
      </div>
      <div className="tip">
        <b>Two-window demo:</b>{" "}
        {config.mode === "local" ? (
          <>
            open this page as <code>?player=A</code> and a second window as <code>?player=B&amp;match=&lt;id&gt;</code> — each window signs with its own
            unlocked dev account on the local FHEVM node.
          </>
        ) : (
          <>open a second browser profile with another wallet and use the <code>?match=&lt;id&gt;</code> link.</>
        )}
      </div>
    </div>
  );
}

// ---------- waiting for opponent ----------
export function WaitingRoom({ g }: { g: Game }) {
  const m = g.match!;
  const isA = g.me.toLowerCase() === m.playerA.toLowerCase();
  const link = (() => {
    const u = new URL(window.location.href);
    u.searchParams.set("match", m.id.toString());
    if (config.mode === "local") u.searchParams.set("player", "B");
    u.searchParams.delete("account");
    return u.toString();
  })();
  return (
    <section className="waiting-room">
      <div className="spinner" />
      <h2>
        Match <span className="mono">#{m.id.toString()}</span> is open
      </h2>
      <p>{isA ? "Waiting for your opponent to join. Joining deals the six crates." : "Player A is waiting. Join to deal round 1."}</p>
      <div className="hint" data-testid="join-deadline">
        {m.turnDeadline > g.now ? <>Join window closes in <b className="mono">{fmtClock(m.turnDeadline - g.now)}</b></> : "Join window has closed"}
      </div>
      <TimeoutBar g={g} />
      <div className="share mono" data-testid="share-link">
        {link}
      </div>
      <div className="cta-row center">
        {isA ? (
          <button className="btn ghost" disabled={!!g.busy} onClick={g.actions.cancelMatch}>
            Cancel match
          </button>
        ) : (
          <button className="btn cyan big" data-testid="join-open" disabled={!!g.busy} onClick={() => g.actions.joinMatch(m.id)}>
            Join &amp; deal <span className="sub">joinAndDeal</span>
          </button>
        )}
      </div>
    </section>
  );
}

// ---------- verdict ----------
const outcomeText = (o: number, ri: number) => (o === 0 ? `ROUND ${ri + 1} TIE` : o === 1 ? `CUTTER WINS ROUND ${ri + 1}` : `CHOOSER WINS ROUND ${ri + 1}`);

export function Verdict({ g }: { g: Game }) {
  const m = g.match!;
  const ri = m.roundIndex;
  const r = g.rounds[ri];
  const completed = m.phase === Phase.Completed;
  const aborted = completed && !r;
  const exp = completed ? g.expiredInfo : null;
  const name = (a: string) => (a.toLowerCase() === m.playerA.toLowerCase() ? "PLAYER A" : "PLAYER B");
  const roundCutter = ri === 0 ? m.playerA : m.playerB;
  const roundChooser = ri === 0 ? m.playerB : m.playerA;
  const myRole = roleIn(m, ri, g.me);
  const outcome = r?.clearOutcome ?? 0;
  const youWon = r && !r.timedOut && ((outcome === 1 && myRole === "cutter") || (outcome === 2 && myRole === "chooser"));
  const youAreA = g.me.toLowerCase() === m.playerA.toLowerCase();
  const final = m.scoreA === m.scoreB ? "MATCH DRAW" : m.scoreA > m.scoreB ? "PLAYER A WINS THE MATCH" : "PLAYER B WINS THE MATCH";
  const youWonMatch = (m.scoreA > m.scoreB && youAreA) || (m.scoreB > m.scoreA && !youAreA && myRole !== "observer");
  return (
    <section className="verdict">
      {aborted ? (
        <div className="banner neutral" data-testid="match-closed">
          {exp ? "LOBBY EXPIRED" : "MATCH CANCELLED"}
          <small>{exp ? "Nobody joined within the join window. No crates were dealt." : "Player A cancelled before anyone joined."}</small>
        </div>
      ) : (
        <>
          {exp && (
            <div className="banner neutral" data-testid="match-expired">
              MATCH EXPIRED
              <small>
                {exp.phase === Phase.Resolving
                  ? "The public outcome proof was not settled in time: this round awards no point."
                  : "Round 2 was not started in time: the match closed with the current score."}
              </small>
            </div>
          )}
          {!(exp && exp.phase === Phase.Resolving) && <div className={`banner ${outcome === 0 ? "neutral" : outcome === 1 ? "amber" : "cyan"}`} data-testid="round-verdict">
            {r?.timedOut ? `${name(outcome === 1 ? roundCutter : roundChooser)} WINS ROUND ${ri + 1} ON TIMEOUT` : outcomeText(outcome, ri)}
            {myRole !== "observer" && !r?.timedOut && <small>{outcome === 0 ? "even medians" : youWon ? "that's you" : "not this time"}</small>}
            {r?.timedOut && <small>the {outcome === 1 ? "Chooser" : "Cutter"} missed the deadline · no crate was decrypted</small>}
          </div>}
          {r?.timedOut || (exp && exp.phase === Phase.Resolving) ? (
            <div className="callout">
              <b>0 of 6</b> crate grades were decrypted on-chain, and this round published no outcome at all.
            </div>
          ) : (
            <div className="callout">
              <b>0 of 6</b> crate grades were decrypted on-chain. Only the 2-bit outcome code <span className="mono">{outcome}</span> was made public and verified
              by <span className="mono">FHE.checkSignatures</span>.
            </div>
          )}
          <RoundRecap g={g} ri={ri} />
          <MatchHistory g={g} />
          {completed ? (
            <div className={`banner final ${m.scoreA === m.scoreB ? "neutral" : "win"}`} data-testid="match-result">
              {final}
              <small>
                {m.scoreA} : {m.scoreB}
                {myRole !== "observer" && m.scoreA !== m.scoreB ? (youWonMatch ? " · you win" : " · you lose") : ""}
              </small>
            </div>
          ) : (
            <div className="cta-row center">
              <button className="btn primary big" data-testid="start-round2" disabled={!!g.busy} onClick={g.actions.startRound2}>
                Start round 2 · swap roles <span className="sub">startRound2 · fresh deal</span>
              </button>
            </div>
          )}
          {completed && (
            <div className="cta-row center">
              <button className="btn ghost" data-testid="new-match" onClick={g.actions.leaveMatch}>
                New match
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function MatchHistory({ g }: { g: Game }) {
  const m = g.match!;
  const rows = [0, 1].filter((i) => g.rounds[i]?.finalized);
  if (!rows.length) return null;
  const name = (addr: string) => (addr.toLowerCase() === m.playerA.toLowerCase() ? "Player A" : "Player B");
  return (
    <table className="history" data-testid="history">
      <thead>
        <tr>
          <th>Round</th>
          <th>Cutter</th>
          <th>Chooser</th>
          <th>Chooser took</th>
          <th>Public outcome</th>
          <th>Point</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((i) => {
          const r = g.rounds[i]!;
          const cutter = i === 0 ? m.playerA : m.playerB;
          const chooser = i === 0 ? m.playerB : m.playerA;
          const o = r.clearOutcome;
          const winner = o === 1 ? name(cutter) : o === 2 ? name(chooser) : "—";
          return (
            <tr key={i}>
              <td>{i + 1}</td>
              <td className="amber">{name(cutter)}</td>
              <td className="cyan">{name(chooser)}</td>
              <td>{r.timedOut ? "—" : `Box ${r.chooserPickedBoxX ? "X" : "Y"}`}</td>
              <td className="mono">{r.timedOut ? `${o === 1 ? "chooser" : "cutter"} timed out` : `${o} · ${o === 0 ? "tie" : o === 1 ? "cutter wins" : "chooser wins"}`}</td>
              <td>{winner === "—" ? "none" : `+1 ${winner}`}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function RoundRecap({ g, ri }: { g: Game; ri: number }) {
  const r = g.rounds[ri];
  const m = g.match!;
  if (!r || r.boxXMask === 0) return null;
  const role = roleIn(m, ri, g.me);
  const xs = maskToIdx(r.boxXMask);
  const known: Record<number, number> = {};
  for (const s of visibleSlots(role)) if (r.crates[s] in g.clear) known[s] = g.clear[r.crates[s]];
  const fmt = (idx: number[]) => idx.map((i) => (i in known ? known[i] : "?")).join(" · ");
  const ys = [0, 1, 2, 3, 4, 5].filter((i) => !xs.includes(i));
  const allKnown = (idx: number[]) => idx.every((i) => i in known);
  return (
    <div className="recap">
      <SplitPreview g={g} ri={ri} />
      <div className="hint center">
        What you can see — Box X: {fmt(xs)}
        {allKnown(xs) ? ` (median ${median3(...(xs.map((i) => known[i]) as [number, number, number]))})` : ""} · Box Y: {fmt(ys)}. The rest stays sealed forever.
      </div>
    </div>
  );
}

// ---------- inspector ----------
export function Inspector({ g, onClose }: { g: Game; onClose: () => void }) {
  const [ri, setRi] = useState<number | null>(null);
  const m = g.match;
  const shownRi = ri ?? g.roundIndex;
  const r = g.rounds[shownRi];
  const role = m ? roleIn(m, shownRi, g.me) : "observer";
  const proof = g.proofs[shownRi];
  const opp = role === "cutter" ? 3 : 0;
  return (
    <aside className="inspector" data-testid="inspector">
      <div className="insp-head">
        <h3>On-chain view vs your view</h3>
        <button className="btn ghost small" onClick={onClose}>
          ✕
        </button>
      </div>
      {!m || !r ? (
        <p className="hint">No crates dealt yet. Once a round is dealt, every ciphertext handle the contract stores is listed here next to what this wallet can read.</p>
      ) : (
        <>
          <div className="tabs">
            {[0, 1].map((i) => (
              <button key={i} className={`tab ${shownRi === i ? "on" : ""}`} disabled={!g.rounds[i]} onClick={() => setRi(i)}>
                Round {i + 1}
              </button>
            ))}
            <span className="pill">you: {role}</span>
          </div>
          <table className="insp-table">
            <thead>
              <tr>
                <th>Crate</th>
                <th>On-chain (anyone)</th>
                <th>ACL</th>
                <th>Public</th>
                <th>Your view</th>
              </tr>
            </thead>
            <tbody>
              {r.crates.map((h, i) => {
                const mine = visibleSlots(role).includes(i);
                return (
                  <tr key={i} data-testid={`insp-row-${i}`}>
                    <td>#{i}</td>
                    <td className="mono handle" title={h}>
                      {handlePrefix(h, 22)}
                    </td>
                    <td>
                      <span className={`acl ${i < 3 ? "amber" : "cyan"}`}>{i < 3 ? "Cutter" : "Chooser"}</span>
                    </td>
                    <td className="no">NO</td>
                    <td className="mono">{mine ? (h in g.clear ? <b className="ok">{g.clear[h]}</b> : <span className="muted">sealed · inspect</span>) : <span className="locked">🔒 denied</span>}</td>
                  </tr>
                );
              })}
              <tr className="outcome-row">
                <td>outcome</td>
                <td className="mono handle" title={r.outcomeHandle}>
                  {isZeroHandle(r.outcomeHandle) ? "— (not computed)" : handlePrefix(r.outcomeHandle, 22)}
                </td>
                <td>contract</td>
                <td className="yes">{isZeroHandle(r.outcomeHandle) ? "—" : "YES · 2-bit"}</td>
                <td className="mono">{r.finalized ? <b className="ok">{r.clearOutcome}</b> : "—"}</td>
              </tr>
            </tbody>
          </table>
          <div className="insp-meta mono">
            boxXMask = {r.boxXMask ? `0b${r.boxXMask.toString(2).padStart(6, "0")}` : "—"} · phase = {PHASE_LABEL[m.phase as Phase]}
          </div>
          {proof && (
            <div className="proof">
              <div className="proof-title">Public decryption proof (outcome only)</div>
              <div className="mono small">clear = {proof.clear} · abi = {shortHandle(proof.abi, 8)}</div>
              <div className="mono small wrap">proof = {shortHandle(proof.proof, 24)}</div>
            </div>
          )}
          {role !== "observer" && (
            <div className="peek">
              <button className="btn danger" data-testid="peek" disabled={!!g.busy} onClick={() => g.actions.peek(opp, shownRi)}>
                Attempt unauthorized peek on opponent crate #{opp}
              </button>
            </div>
          )}
          {g.peeks.length > 0 && (
            <pre className="peek-log" data-testid="peek-log">
              {g.peeks
                .slice(0, 4)
                .map((p) => `[${new Date(p.at).toLocaleTimeString()}] userDecrypt(crate #${p.crate}) by ${shortAddr(p.who)}\n  → ${p.ok ? "OK " : "REJECTED: "}${p.message.slice(0, 220)}`)
                .join("\n")}
            </pre>
          )}
        </>
      )}
      <h4>This wallet's transactions</h4>
      <ul className="txs" data-testid="tx-list">
        {g.txs.length === 0 && <li className="muted">none yet</li>}
        {g.txs.map((t) => {
          const url = txUrl(t.hash);
          return (
            <li key={t.hash}>
              <span className={`st ${t.status}`}>{t.status === "pending" ? "…" : t.status === "ok" ? "✓" : "✗"}</span>
              <b>{t.label}</b>
              {url ? (
                <a href={url} target="_blank" rel="noreferrer" className="mono">
                  {shortHandle(t.hash, 6)}
                </a>
              ) : (
                <span className="mono">{shortHandle(t.hash, 6)}</span>
              )}
              {t.gasUsed !== undefined && <span className="gas">{Number(t.gasUsed).toLocaleString()} gas</span>}
            </li>
          );
        })}
      </ul>
      {g.contractAddress && addressUrl(g.contractAddress) && (
        <a className="btn link" href={addressUrl(g.contractAddress)!} target="_blank" rel="noreferrer">
          Contract on Etherscan ↗
        </a>
      )}
    </aside>
  );
}
