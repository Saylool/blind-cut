import { useState } from "react";
import { useGame } from "./useGame";
import { Phase } from "./contract/client";
import { Header, Inspector, Lobby, Verdict, WaitingRoom } from "./components/Screens";
import { ChoosePanel, CrateStrip, MatchBar, TimeoutBar, PartitionBuilder, ResolvingPanel, WaitPanel } from "./components/Play";

export default function App() {
  const g = useGame();
  const [inspectorOpen, setInspectorOpen] = useState(() => new URLSearchParams(window.location.search).get("inspector") === "1");
  const m = g.match;

  let body;
  if (g.matchId === null) body = <Lobby g={g} />;
  else if (!m || (m.phase !== Phase.WaitingForOpponent && !g.round && m.phase !== Phase.Completed)) body = <div className="loading">Loading match #{g.matchId.toString()}…</div>;
  else if (m.phase === Phase.WaitingForOpponent) body = <WaitingRoom g={g} />;
  else
    body = (
      <>
        <MatchBar g={g} />
        <TimeoutBar g={g} />
        {m.phase === Phase.BetweenRounds || m.phase === Phase.Completed ? (
          <Verdict g={g} />
        ) : (
          <>
            {!(m.phase === Phase.SplitPending && g.role === "cutter") && <CrateStrip g={g} />}
            {m.phase === Phase.SplitPending && g.role === "cutter" && <PartitionBuilder key={`split-${m.roundIndex}`} g={g} />}
            {m.phase === Phase.SplitPending && g.role !== "cutter" && <WaitPanel g={g} />}
            {m.phase === Phase.ChoosePending && g.role === "chooser" && <ChoosePanel g={g} />}
            {m.phase === Phase.ChoosePending && g.role !== "chooser" && <WaitPanel g={g} />}
            {m.phase === Phase.Resolving && <ResolvingPanel g={g} />}
          </>
        )}
      </>
    );

  return (
    <div className={`app ${inspectorOpen ? "with-inspector" : ""}`}>
      <Header g={g} inspectorOpen={inspectorOpen} toggleInspector={() => setInspectorOpen((v) => !v)} />
      <div className="layout">
        <main className="main">
          {g.error && (
            <div className="error" data-testid="error" onClick={() => g.setError(null)}>
              {g.error}
              <small>click to dismiss</small>
            </div>
          )}
          {g.busy && (
            <div className="busy" data-testid="busy">
              <span className="spinner small" />
              {g.busy}…
            </div>
          )}
          {body}
        </main>
        {inspectorOpen && <Inspector g={g} onClose={() => setInspectorOpen(false)} />}
      </div>
    </div>
  );
}
