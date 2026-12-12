import { useState, type ReactNode } from "react";
import { addressUrl, config, DEMO_MATCH_ID, txUrl } from "../config";
import { isZeroHandle, maskToIdx, median3, Phase, PHASE_LABEL } from "../contract/client";
import { roleIn, visibleSlots, type Game } from "../useGame";
import { CrateArt, handlePrefix, shortHandle } from "./Crate";
import { Stamp } from "./Board";
import { fmtClock, SplitPreview, TimeoutBar } from "./Play";
import { isMuted, setMuted } from "../sfx";

export const shortAddr = (a: string) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "—");
export type View = "landing" | "practice" | "chain";
const chainName = config.mode === "local" ? "local chain" : "Sepolia";

// ---------- header ----------
export function Header({ g, view, goHome, inspectorOpen, toggleInspector, openSealed }: {
  g?: Game;
  view: View | "watch";
  goHome: () => void;
  inspectorOpen?: boolean;
  toggleInspector?: () => void;
  openSealed: () => void;
}) {
  const [muted, setM] = useState(isMuted());
  return (
    <header className="topbar">
      <button className="brand" onClick={goHome} title="Back to the table">
        <svg viewBox="0 0 48 36" width="44" height="33" aria-hidden>
          <rect x="3" y="9" width="42" height="24" className="logo-crate" />
          <rect x="1" y="5" width="46" height="6" className="logo-lid" />
          <path d="M24 2 V35" className="logo-cut" />
        </svg>
        <span>BLIND CUT</span>
      </button>
      <nav className="top-right">
        {view === "chain" && g && (
          <>
            <span className={`paper-tag net-${config.mode}`} data-testid="net-pill">
              {config.mode === "local" ? "local test chain" : "Sepolia test network"}
            </span>
            {g.session ? (
              <span className="paper-tag wallet" data-testid="wallet" title={g.me}>
                {config.mode === "local" ? `dev #${config.localAccount} · ` : ""}
                {shortAddr(g.me)}
              </span>
            ) : null}
            {g.matchId !== null && (
              <button className={`btn ghost ${inspectorOpen ? "on" : ""}`} data-testid="toggle-inspector" onClick={toggleInspector}>
                Ledger: on-chain view vs your view
              </button>
            )}
          </>
        )}
        <button className="btn ghost" data-testid="open-sealed" onClick={openSealed}>
          How it's sealed
        </button>
        {view !== "watch" && <button
          className="btn ghost quiet"
          aria-pressed={!muted}
          onClick={() => {
            setMuted(!muted);
            setM(!muted);
          }}
        >
          {muted ? "Sound off" : "Sound on"}
        </button>}
      </nav>
    </header>
  );
}

// ---------- landing: the table itself ----------
export function Landing({ go }: { go: (v: View) => void }) {
  return (
    <section className="landing">
      <div className="landing-crates" aria-hidden>
        {(["cutter", "chooser"] as const).map((zone) => (
          <div key={zone} className={`landing-group zone-${zone}`}>
            <div className="landing-row">
              {(zone === "cutter" ? [0, 1, 2] : [3, 4, 5]).map((i) => (
                <div key={i} className="landing-crate" style={{ ["--i" as string]: i }}>
                  <CrateArt index={i} open={zone === "cutter"} seal={zone === "cutter" ? null : "locked"} />
                  <div className="tag">
                    <div className={`tag-grade ${zone === "cutter" ? "" : "sealed"}`}>{zone === "cutter" ? <b>{[11, 4, 13][i]}</b> : <b>?</b>}</div>
                  </div>
                </div>
              ))}
            </div>
            <div className="chalk-label">{zone === "cutter" ? "yours to look in" : "sealed to you"}</div>
          </div>
        ))}
      </div>
      <h1 className="landing-line">Six sealed crates. You see three. One cuts, one chooses.</h1>
      <p className="landing-sub">The higher middle grade wins. Zama FHEVM keeps every grade encrypted on chain; only the winner is revealed.</p>
      <div className="landing-actions">
        <button className="btn cut big" data-testid="try-practice" onClick={() => go("practice")}>
          Try a round vs bot <span className="sub">practice · no wallet</span>
        </button>
        <button className="btn big" data-testid="play-chain" onClick={() => go("chain")}>
          Play on {chainName} <span className="sub">two players · sealed for real</span>
        </button>
      </div>
      {DEMO_MATCH_ID !== null && (
        <a className="btn link" href={`?watch=${DEMO_MATCH_ID}&net=sepolia`} data-testid="watch-demo">
          Watch a finished Sepolia match
        </a>
      )}
    </section>
  );
}

// ---------- chain lobby ----------
export function ChainLobby({ g, go }: { g: Game; go: (v: View) => void }) {
  const [joinId, setJoinId] = useState("");
  const ready = !!g.session && !!g.contractAddress;
  if (!ready) return <PlayOnChain g={g} go={go} />;
  return (
    <div className="lobby">
      <div className="forms">
        <div className="paper form">
          <div className="form-head">Open a table</div>
          <p>You sit as Player A and cut first. Send the table number or link to your opponent.</p>
          <button className="btn cut big" data-testid="create-match" disabled={!!g.busy} onClick={g.actions.createMatch}>
            Open a table <span className="sub">you cut first</span>
          </button>
        </div>
        <div className="paper form tilt-r">
          <div className="form-head">Join a table</div>
          <p>Joining deals round 1: six sealed crates are drawn inside your join transaction.</p>
          <div className="join-row">
            <label>
              Table no.
              <input data-testid="join-id" inputMode="numeric" placeholder="—" value={joinId} onChange={(e) => setJoinId(e.target.value.replace(/\D/g, ""))} />
            </label>
            <button className="btn choose big" data-testid="join-match" disabled={!joinId || !!g.busy} onClick={() => g.actions.joinMatch(BigInt(joinId))}>
              Sit down and deal <span className="sub">six sealed crates</span>
            </button>
          </div>
          <div className="form-links">
            {g.nextMatchId !== null && g.nextMatchId > 1n && (
              <button className="btn link" data-testid="latest-match" onClick={() => setJoinId((g.nextMatchId! - 1n).toString())}>
                newest table on this contract: {(g.nextMatchId - 1n).toString()}
              </button>
            )}
            <button className="btn link" disabled={!joinId} onClick={() => g.actions.openMatch(BigInt(joinId))}>
              or only watch table {joinId || "…"}
            </button>
          </div>
        </div>
      </div>
      <p className="pencil">
        {config.mode === "local" ? (
          <>Two windows on one machine: open this page with ?player=A and a second one with ?player=B&amp;match=&lt;table&gt;. Each signs with its own unlocked dev account.</>
        ) : (
          <>Your opponent needs their own wallet. Send them the link with ?match=&lt;table&gt;.</>
        )}
      </p>
    </div>
  );
}

/** Calm "how to sit down" state when there is no wallet or no contract yet. */
function PlayOnChain({ g, go }: { g: Game; go: (v: View) => void }) {
  const hasWallet = typeof window !== "undefined" && !!(window as unknown as { ethereum?: unknown }).ethereum;
  const local = config.mode === "local";
  const connectBtn = (label: string) => (
    <button className="btn choose small-btn" data-testid="connect" disabled={g.connecting || (!local && !hasWallet)} onClick={g.actions.doConnect}>
      {g.connecting ? "Connecting…" : label}
    </button>
  );
  const steps: { ok: boolean; t: string; d: ReactNode }[] = local
    ? [
        { ok: !!g.session, t: "Start the local test chain", d: g.session ? "connected on 127.0.0.1:8545" : <>run <b>npm run chain</b>, then {connectBtn("try again")}</> },
        { ok: !!g.contractAddress, t: "Deploy the BLIND CUT contract to it", d: g.contractAddress ? shortAddr(g.contractAddress) : <>run <b>npm run deploy:local</b> and reload</> },
        { ok: false, t: "Open a table, then join it from a second window", d: "use ?player=B in the second window" },
      ]
    : [
        { ok: hasWallet, t: "Install a browser wallet such as MetaMask", d: hasWallet ? "found in this browser" : "none found in this browser yet" },
        { ok: false, t: "Switch it to Sepolia and add a little test ETH", d: "test ETH is free from any Sepolia faucet" },
        { ok: !!g.session, t: "Connect the wallet here", d: g.session ? shortAddr(g.me) : connectBtn("Connect wallet") },
        { ok: false, t: "Open a table and send the link to a second player", d: "they join with their own wallet; the deal happens in their join" },
      ];
  return (
    <div className="chain-setup" data-testid="play-on-chain">
      <div className="paper setup-card">
        <div className="form-head">Play on {chainName}</div>
        {!local && !g.session && g.matchId !== null && <p>You were invited to table {g.matchId.toString()}. Connect your wallet to join.</p>}
        <p>
          The real game runs on {local ? "a local copy of the FHEVM chain" : "the Sepolia test network"}. The contract keeps every grade encrypted; your wallet can
          open only your three crates, and only the winner of each round is ever made public.
        </p>
        <ol className="steps-list">
          {steps.map((it, i) => (
            <li key={i} className={it.ok ? "ok" : ""}>
              <span className="step-mark" aria-label={it.ok ? "done" : `step ${i + 1}`}>
                {it.ok ? (
                  <svg viewBox="0 0 20 20" aria-hidden>
                    <path d="M4 10 l4 5 l9 -12" className="tick" />
                  </svg>
                ) : (
                  i + 1
                )}
              </span>
              <span>
                {it.t}
                <small>{it.d}</small>
              </span>
            </li>
          ))}
        </ol>
        {!g.contractAddress && !local && (
          <p className="pencil note-box">
            This public page has no contract address yet, so the sealed table cannot open here. The contract, its tests and a local two-window setup are in the{" "}
            <a href="https://github.com/Saylool/blind-cut" target="_blank" rel="noreferrer">
              repository
            </a>
            .
          </p>
        )}
        {g.connectError && (
          <p className="pencil small" data-testid="connect-note">
            {local ? "The local chain did not answer" : "The wallet did not connect"}: {g.connectError.slice(0, 160)}
          </p>
        )}
        <button className="btn link" onClick={() => go("landing")}>
          back to the table
        </button>
      </div>
      <div className="paper setup-side tilt-r">
        <div className="side-crates" aria-hidden>
          {[0, 1, 2].map((i) => (
            <CrateArt key={i} index={i} open={i === 1} seal={i === 1 ? null : "locked"} />
          ))}
        </div>
        <div className="form-head small">Meanwhile, practice</div>
        <p>The same rules against a bot, right here in your browser. Two rounds, about a minute, no wallet. Nothing is encrypted in practice.</p>
        <button className="btn cut big" data-testid="setup-practice" onClick={() => go("practice")}>
          Try a round vs bot
        </button>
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
    <section className="waiting-room paper">
      <div className="form-head">Table {m.id.toString()} is open</div>
      <p>{isA ? "Waiting for your opponent to sit down. Joining deals the six crates." : "Player A is waiting. Sit down to deal round 1."}</p>
      <div className="hint" data-testid="join-deadline">
        {m.turnDeadline > g.now ? (
          <>
            Join window closes in <b>{fmtClock(m.turnDeadline - g.now)}</b>
          </>
        ) : (
          "Join window has closed"
        )}
      </div>
      <TimeoutBar g={g} />
      <div className="share" data-testid="share-link">
        {link}
      </div>
      <div className="cta-row">
        {isA ? (
          <button className="btn ghost-ink" disabled={!!g.busy} onClick={g.actions.cancelMatch}>
            Cancel the table
          </button>
        ) : (
          <button className="btn choose big" data-testid="join-open" disabled={!!g.busy} onClick={() => g.actions.joinMatch(m.id)}>
            Sit down and deal <span className="sub">six sealed crates</span>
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
  if (aborted)
    return (
      <section className="verdict">
        <div className="verdict-tag paper">
          <Stamp tone="ink" size="lg" testId="match-closed" sub={exp ? "Nobody joined within the join window. No crates were dealt." : "Player A cancelled before anyone joined."} sound>
            {exp ? "LOBBY EXPIRED" : "MATCH CANCELLED"}
          </Stamp>
        </div>
        <div className="cta-row">
          <button className="btn" data-testid="new-match" onClick={g.actions.leaveMatch}>
            Back to the lobby
          </button>
        </div>
      </section>
    );
  const noOutcome = r?.timedOut || (exp && exp.phase === Phase.Resolving);
  return (
    <section className="verdict">
      <div className="verdict-top">
        <div className="verdict-tag paper">
          {exp && (
            <Stamp tone="ink" size="sm" testId="match-expired" tilt={3} sub={exp.phase === Phase.Resolving ? "The round was not settled in time: it awards no point." : "Round 2 was not dealt in time: the match closed with the current score."}>
              MATCH EXPIRED
            </Stamp>
          )}
          {!(exp && exp.phase === Phase.Resolving) && (
            <Stamp
              tone={outcome === 0 ? "ink" : outcome === 1 ? "red" : "blue"}
              size="lg"
              testId="round-verdict"
              sound
              sub={
                r?.timedOut
                  ? `the ${outcome === 1 ? "Chooser" : "Cutter"} missed the deadline · no crate was opened`
                  : myRole !== "observer"
                    ? outcome === 0
                      ? "equal middle grades"
                      : youWon
                        ? "that's you"
                        : "not this time"
                    : undefined
              }
            >
              {r?.timedOut ? `${name(outcome === 1 ? roundCutter : roundChooser)} WINS ROUND ${ri + 1} ON TIMEOUT` : outcomeText(outcome, ri)}
            </Stamp>
          )}
          <p className="verdict-note">
            {noOutcome ? (
              <>No grade was ever opened, and this round made no result public.</>
            ) : (
              <>
                No grade was ever opened on chain. Only the result code <b>{outcome}</b> was made public, and the contract checked its signed proof before scoring.
              </>
            )}
          </p>
        </div>
      </div>
      <RoundRecap g={g} ri={ri} />
      {completed ? (
        <div className="final-row">
          <MatchHistory g={g} />
          <div className={`final-tag paper ${m.scoreA === m.scoreB ? "draw" : "win"}`} data-testid="match-result">
            <span className="final-main">{final}</span>
            <small>
              {m.scoreA} : {m.scoreB}
              {myRole !== "observer" && m.scoreA !== m.scoreB ? (youWonMatch ? " · you win" : " · you lose") : ""}
            </small>
          </div>
          <button className="btn" data-testid="new-match" onClick={g.actions.leaveMatch}>
            New match
          </button>
        </div>
      ) : (
        <div className="final-row">
          <MatchHistory g={g} />
          <button className="btn cut big" data-testid="start-round2" disabled={!!g.busy} onClick={g.actions.startRound2}>
            Deal round 2 <span className="sub">swap roles · six fresh sealed crates</span>
          </button>
        </div>
      )}
    </section>
  );
}

function MatchHistory({ g }: { g: Game }) {
  const m = g.match!;
  const rows = [0, 1].filter((i) => g.rounds[i]?.finalized);
  if (!rows.length) return null;
  const name = (addr: string) => (addr.toLowerCase() === m.playerA.toLowerCase() ? "A" : "B");
  return (
    <table className="history paper" data-testid="history">
      <thead>
        <tr>
          <th>Round</th>
          <th>Cut</th>
          <th>Chose</th>
          <th>Took</th>
          <th>Public result</th>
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
              <td className="ink-cut">{name(cutter)}</td>
              <td className="ink-choose">{name(chooser)}</td>
              <td>{r.timedOut ? "—" : `Box ${r.chooserPickedBoxX ? "X" : "Y"}`}</td>
              <td>{r.timedOut ? `${o === 1 ? "Chooser" : "Cutter"} timed out` : `${o} · ${o === 0 ? "tie" : o === 1 ? "Cutter wins" : "Chooser wins"}`}</td>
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
      <div className="recap-strip">
        What you could see: Box X {fmt(xs)}
        {allKnown(xs) ? ` (middle ${median3(...(xs.map((i) => known[i]) as [number, number, number]))})` : ""} · Box Y {fmt(ys)}. The rest stays sealed for good.
      </div>
    </div>
  );
}

// ---------- ledger: on-chain view vs your view ----------
export function Inspector({ g, onClose }: { g: Game; onClose: () => void }) {
  const [ri, setRi] = useState<number | null>(null);
  const m = g.match;
  const shownRi = ri ?? g.roundIndex;
  const r = g.rounds[shownRi];
  const role = m ? roleIn(m, shownRi, g.me) : "observer";
  const proof = g.proofs[shownRi];
  const opp = role === "cutter" ? 3 : 0;
  return (
    <aside className="inspector ledger" data-testid="inspector">
      <div className="insp-head">
        <h3>Ledger · on-chain view vs your view</h3>
        <button className="btn ghost-ink small" onClick={onClose} aria-label="Close the ledger">
          close
        </button>
      </div>
      <p className="ledger-lead">Everything in the second column is public: anyone can read it from the chain, but each entry is a sealed number. Only the result row is ever opened.</p>
      {!m || !r ? (
        <p className="hint">No crates dealt yet. Once a round is dealt, every sealed value the contract stores is written here next to what this wallet can read.</p>
      ) : (
        <>
          <div className="tabs">
            {[0, 1].map((i) => (
              <button key={i} className={`tab ${shownRi === i ? "on" : ""}`} disabled={!g.rounds[i]} onClick={() => setRi(i)}>
                Round {i + 1}
              </button>
            ))}
            <span className="ledger-role">you: {role}</span>
          </div>
          <table className="insp-table">
            <thead>
              <tr>
                <th>Lot</th>
                <th>Stored on chain (anyone can read)</th>
                <th>May open</th>
                <th>Public</th>
                <th>You see</th>
              </tr>
            </thead>
            <tbody>
              {r.crates.map((h, i) => {
                const mine = visibleSlots(role).includes(i);
                return (
                  <tr key={i} data-testid={`insp-row-${i}`}>
                    <td>{i}</td>
                    <td className="handle" title={h}>
                      {handlePrefix(h, 18)}
                    </td>
                    <td className={i < 3 ? "ink-cut" : "ink-choose"}>{i < 3 ? "Cutter" : "Chooser"}</td>
                    <td className="no">no</td>
                    <td>{mine ? h in g.clear ? <b className="ok">{g.clear[h]}</b> : <span className="muted">lid on</span> : <span className="locked">refused</span>}</td>
                  </tr>
                );
              })}
              <tr className="outcome-row">
                <td>result</td>
                <td className="handle" title={r.outcomeHandle}>
                  {isZeroHandle(r.outcomeHandle) ? "— not computed yet" : handlePrefix(r.outcomeHandle, 18)}
                </td>
                <td>contract</td>
                <td className="yes">{isZeroHandle(r.outcomeHandle) ? "—" : "yes"}</td>
                <td>{r.finalized ? <b className="ok">{r.clearOutcome}</b> : "—"}</td>
              </tr>
            </tbody>
          </table>
          <div className="insp-meta">
            split mask {r.boxXMask ? `0b${r.boxXMask.toString(2).padStart(6, "0")}` : "—"} · {PHASE_LABEL[m.phase as Phase]}
          </div>
          {proof && (
            <div className="proof">
              <div className="proof-title">Signed proof for the result (the only thing opened)</div>
              <div className="small">
                clear = {proof.clear} · abi = {shortHandle(proof.abi, 8)}
              </div>
              <div className="small wrap">proof = {shortHandle(proof.proof, 24)}</div>
            </div>
          )}
          {role !== "observer" && (
            <div className="peek">
              <button className="btn ghost-ink" data-testid="peek" disabled={!!g.busy} onClick={() => g.actions.peek(opp, shownRi)}>
                Try to open lot {opp} (not yours)
              </button>
            </div>
          )}
          {g.peeks.length > 0 && (
            <pre className="peek-log" data-testid="peek-log">
              {g.peeks
                .slice(0, 4)
                .map((p) => `[${new Date(p.at).toLocaleTimeString()}] open lot ${p.crate} as ${shortAddr(p.who)}\n  → ${p.ok ? "OK " : "REJECTED: "}${p.message.slice(0, 200)}`)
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
              <span className={`st ${t.status}`}>{t.status === "pending" ? "…" : t.status === "ok" ? "ok" : "failed"}</span>
              <b>{t.label}</b>
              {url ? (
                <a href={url} target="_blank" rel="noreferrer">
                  {shortHandle(t.hash, 6)}
                </a>
              ) : (
                <span>{shortHandle(t.hash, 6)}</span>
              )}
              {t.gasUsed !== undefined && <span className="gas">{Number(t.gasUsed).toLocaleString()} gas</span>}
            </li>
          );
        })}
      </ul>
      {g.contractAddress && addressUrl(g.contractAddress) && (
        <a className="btn link" href={addressUrl(g.contractAddress)!} target="_blank" rel="noreferrer">
          Contract on Etherscan
        </a>
      )}
    </aside>
  );
}

// ---------- "How it's sealed" drawer ----------
export function SealedDrawer({ onClose }: { onClose: () => void }) {
  return (
    <div className="drawer-wrap" onClick={onClose}>
      <aside className="drawer paper" data-testid="sealed-drawer" onClick={(e) => e.stopPropagation()}>
        <div className="insp-head">
          <h3>How it's sealed</h3>
          <button className="btn ghost-ink small" onClick={onClose}>
            close
          </button>
        </div>
        <p>
          BLIND CUT runs on Zama's FHEVM, a chain where a contract can compute on encrypted numbers without ever decrypting them. Here is what that means at this
          table, in order.
        </p>
        <dl>
          <dt>The deal</dt>
          <dd>The contract draws six random grades from 0 to 15 already encrypted. Nobody, not even whoever deployed it, sees them.</dd>
          <dt>Who may look</dt>
          <dd>
            The contract gives the Cutter the right to open crates 0–2 and the Chooser crates 3–5. Opening happens in your own browser after you sign a request; it
            costs nothing and posts nothing. A request for someone else's crate is refused.
          </dd>
          <dt>The moves</dt>
          <dd>Which crates go in which box, and which box the Chooser takes, are public moves. The grades inside stay sealed.</dd>
          <dt>The judging</dt>
          <dd>
            The contract works out the middle grade of each box and compares them while everything stays encrypted. Only one small result is opened: tie, Cutter
            wins, or Chooser wins. It comes with a signed proof that the contract checks before it gives the point.
          </dd>
          <dt>What never opens</dt>
          <dd>The six grades and the two middle grades, during the match and after it.</dd>
          <dt>Stalling</dt>
          <dd>Each move has a 5 minute clock. If a player lets it run out, the other player claims the round.</dd>
          <dt>Why not simpler tricks</dt>
          <dd>
            With commit-and-reveal someone still has to deal each player only their three grades, and checking the medians would mean revealing all six. A public
            random seed would let both players work out every grade before moving.
          </dd>
        </dl>
        <p className="footnote">
          For the technically curious: grades come from FHE.randEuint8, the per-player rights are ACL grants, the medians use FHE.gt and FHE.select, and the result
          is opened with publicDecrypt and verified on chain with FHE.checkSignatures. The ledger in the game lists every stored value.
        </p>
      </aside>
    </div>
  );
}
