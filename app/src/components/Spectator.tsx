import { config, txUrl, ZERO_ADDRESS } from "../config";
import { CHOOSER_SLOTS, CUTTER_SLOTS, Phase, PHASE_LABEL } from "../contract/client";
import { useWatch } from "../useWatch";
import { finalWatchResult, watchTxLabel, type WatchRound } from "../watch";
import { BoxesView, Stamp, zoneOf, type CrateFor } from "./Board";
import { Crate, shortHandle } from "./Crate";
import { shortAddr } from "./Screens";

const sealedCrate: CrateFor = () => ({ state: { kind: "locked" }, caption: "grade sealed" });
const maskLabel = (mask: number) => `0b${mask.toString(2).padStart(6, "0")}`;

function RoundNotes({ round, completed }: { round: WatchRound; completed: boolean }) {
  const { index, boxXMask, boxYMask, picked, outcome, timedOut } = round;
  return (
    <section className="watch-round" aria-label={`Round ${index + 1}`}>
      <div className="watch-round-heading">
        <div>
          <h2>Round {index + 1}</h2>
          <p className="pencil">{index === 0 ? "A cuts · B chooses" : "B cuts · A chooses"}</p>
        </div>
        <div className="paper watch-outcome">
          {outcome ? (
            <Stamp size="sm" tone={outcome === "Cutter" ? "red" : outcome === "Chooser" ? "blue" : "ink"}>
              {outcome}
            </Stamp>
          ) : (
            <span>{completed ? "Unresolved" : "Pending"}</span>
          )}
          {timedOut && <span>by timeout</span>}
        </div>
      </div>
      {boxXMask !== null && boxYMask !== null ? (
        <>
          <p className="pencil">Box X mask {maskLabel(boxXMask)} · Box Y mask {maskLabel(boxYMask)}</p>
          {!picked && <p className="pencil">No box was taken.</p>}
          <BoxesView small mask={boxXMask} picked={picked} crateFor={sealedCrate} />
        </>
      ) : (
        <>
          <p className="pencil">No split was submitted.</p>
          <div className="watch-unsplit">
            {[...CUTTER_SLOTS, ...CHOOSER_SLOTS].map((index) => (
              <Crate key={index} index={index} zone={zoneOf(index)} compact {...sealedCrate(index)} />
            ))}
          </div>
        </>
      )}
    </section>
  );
}

export function Spectator({ id }: { id: bigint | null }) {
  const { table, transactions, error, historyError, retry } = useWatch(id);
  const match = table?.match;
  const completed = match?.phase === Phase.Completed;
  return (
    <article className="spectator" data-testid="spectator">
      <header className="paper watch-overview">
        <p className="pencil">Spectator · read-only · no wallet</p>
        <h1>{id === null ? "Watch a table" : `Table #${id}`}</h1>
        <p>{config.mode === "sepolia" ? "Sepolia" : "Local test chain"}{match && ` · ${PHASE_LABEL[match.phase]}`}</p>
        {match && (
          <div className="watch-score" aria-label="Match score">
            <div>Player A <b title={match.playerA}>{shortAddr(match.playerA)}</b></div>
            <strong>{match.scoreA}–{match.scoreB}</strong>
            <div>Player B {match.playerB === ZERO_ADDRESS ? <b>Unfilled</b> : <b title={match.playerB}>{shortAddr(match.playerB)}</b>}</div>
          </div>
        )}
        {match && completed && <p className="watch-result"><strong>{finalWatchResult(match, transactions ?? [])}</strong></p>}
        {id === null && <p>Enter a positive table number in the watch link.</p>}
        {id !== null && !table && !error && <p role="status">Fetching the public table…</p>}
        {error && <p role="status">{error} <button className="btn link" onClick={retry}>Retry</button></p>}
      </header>
      {table && (
        <>
          {table.rounds.length > 0 && <p className="pencil">All crate grades remain sealed.</p>}
          {table.rounds.map((round) => <RoundNotes key={round.index} round={round} completed={completed} />)}
          <section className="paper watch-ledger" aria-labelledby="watch-transactions">
            <h2 id="watch-transactions">Match transactions</h2>
            {historyError && <p role="status">Could not load the full transaction history. <button className="btn link" onClick={retry}>Retry</button></p>}
            {!transactions && !historyError && <p role="status">Fetching contract events…</p>}
            {transactions && (
              <ul className="txs" data-testid="watch-tx-list">
                {transactions.map((tx) => {
                  const url = txUrl(tx.hash);
                  return (
                    <li key={tx.hash}>
                      <b>{watchTxLabel(tx)}</b>
                      {url ? <a href={url} target="_blank" rel="noreferrer" title={tx.hash}>{shortHandle(tx.hash)}</a> : <span title={tx.hash}>{shortHandle(tx.hash)}</span>}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </article>
  );
}
