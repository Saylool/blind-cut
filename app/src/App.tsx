import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { useGame } from "./useGame";
import { Phase } from "./contract/client";
import { ChainLobby, Header, Inspector, Landing, SealedDrawer, Verdict, WaitingRoom, type View } from "./components/Screens";
import { ChoosePanel, CrateStrip, MatchBar, TimeoutBar, PartitionBuilder, ResolvingPanel, WaitPanel } from "./components/Play";
import { Practice } from "./components/Practice";
import { Spectator } from "./components/Spectator";
import { parseWatchId } from "./config";
import { lidSound } from "./sfx";

const params = new URLSearchParams(window.location.search);
// Deep links (a match link, a local dev player, an explicit network or contract) open the chain table directly.
const initialView: View = ["match", "player", "account", "net", "contract"].some((k) => params.has(k)) ? "chain" : params.get("view") === "practice" ? "practice" : "landing";

export default function App() {
  return params.has("watch") ? <WatchApp /> : <GameApp />;
}

function AppFrame({ view, header, mainRef, children, inspector, drawer }: {
  view: View | "watch";
  header: ReactNode;
  mainRef?: Ref<HTMLElement>;
  children: ReactNode;
  inspector?: ReactNode;
  drawer?: ReactNode;
}) {
  return (
    <div className={`app view-${view} ${inspector ? "with-inspector" : ""}`}>
      {header}
      <div className="layout">
        <main className="main" ref={mainRef}>{children}</main>
        {inspector}
      </div>
      <footer className="disclaimer">
        <span className="disclaimer-full">Built on Zama FHEVM for the Zama Developer Program Mainnet Season 5. This project is not audited, endorsed or operated by Zama. Use at your own risk. Sepolia testnet only; no real value.</span>
        <span className="disclaimer-short">Not audited, endorsed or operated by Zama · use at your own risk</span>
      </footer>
      {drawer}
    </div>
  );
}

function WatchApp() {
  const [sealedOpen, setSealedOpen] = useState(() => params.get("sealed") === "1");
  return (
    <AppFrame
      view="watch"
      header={<Header view="watch" goHome={() => window.location.assign(window.location.pathname)} openSealed={() => setSealedOpen(true)} />}
      drawer={sealedOpen && <SealedDrawer onClose={() => setSealedOpen(false)} />}
    >
      <Spectator id={parseWatchId(params.get("watch"))} />
    </AppFrame>
  );
}

function GameApp() {
  const g = useGame();
  const [view, setView] = useState<View>(initialView);
  const [inspectorOpen, setInspectorOpen] = useState(() => params.get("inspector") === "1");
  const [sealedOpen, setSealedOpen] = useState(() => params.get("sealed") === "1");
  const mainRef = useRef<HTMLElement>(null);
  const m = g.match;

  // A lid creaks whenever this wallet opens more of its crates.
  const openedCount = Object.keys(g.clear).length;
  const prevOpened = useRef(openedCount);
  useEffect(() => {
    if (openedCount > prevOpened.current) lidSound();
    prevOpened.current = openedCount;
  }, [openedCount]);

  let body;
  if (view === "landing") body = <Landing go={setView} />;
  else if (view === "practice") body = <Practice go={setView} mainRef={mainRef} />;
  else if (g.matchId === null || !g.session || !g.contractAddress) body = <ChainLobby g={g} go={setView} />;
  else if (!m || (m.phase !== Phase.WaitingForOpponent && !g.round && m.phase !== Phase.Completed)) body = <div className="loading pencil">Fetching table {g.matchId.toString()}…</div>;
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
            {/* the crate strip only while the split is pending; afterwards the boxes show every crate */}
            {m.phase === Phase.SplitPending && g.role !== "cutter" && <CrateStrip g={g} />}
            {m.phase === Phase.SplitPending && g.role === "cutter" && <PartitionBuilder key={`split-${m.roundIndex}`} g={g} />}
            {m.phase === Phase.SplitPending && g.role !== "cutter" && <WaitPanel g={g} />}
            {m.phase === Phase.ChoosePending && g.role === "chooser" && <ChoosePanel g={g} />}
            {m.phase === Phase.ChoosePending && g.role !== "chooser" && <WaitPanel g={g} />}
            {m.phase === Phase.Resolving && <ResolvingPanel g={g} />}
          </>
        )}
      </>
    );

  const showInspector = view === "chain" && inspectorOpen;
  return (
    <AppFrame
      view={view}
      header={<Header g={g} view={view} goHome={() => setView("landing")} inspectorOpen={inspectorOpen} toggleInspector={() => setInspectorOpen((v) => !v)} openSealed={() => setSealedOpen(true)} />}
      mainRef={mainRef}
      inspector={showInspector && <Inspector g={g} onClose={() => setInspectorOpen(false)} />}
      drawer={sealedOpen && <SealedDrawer onClose={() => setSealedOpen(false)} />}
    >
      {view === "chain" && g.error && (
        <div className="slip note" data-testid="error" onClick={() => g.setError(null)} role="status">
          <span>{g.error}</span>
          <small>dismiss</small>
        </div>
      )}
      {view === "chain" && g.busy && (
        <div className="slip busy" data-testid="busy">
          <span className="pencil-dots" aria-hidden />
          {g.busy}…
        </div>
      )}
      {body}
    </AppFrame>
  );
}
