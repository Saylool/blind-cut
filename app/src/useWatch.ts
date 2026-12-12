import { useEffect, useState } from "react";
import { isError, type JsonRpcProvider, type Log } from "ethers";
import { createReadProvider, nextPollDelay } from "./chain";
import { config, firstContractBlock, resolveContractAddress } from "./config";
import { BlindCutClient, Phase } from "./contract/client";
import { readWatchLogs, readWatchTable, watchTransactions, type WatchTable, type WatchTx } from "./watch";

const WATCH_POLL_MS = config.mode === "local" ? 2500 : 18_000;

export function useWatch(id: bigint | null) {
  const [table, setTable] = useState<WatchTable | null>(null);
  const [transactions, setTransactions] = useState<WatchTx[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (id === null) return;
    const matchId = id;
    let active = true;
    let provider: JsonRpcProvider | undefined;
    let stopWatching = () => {};

    async function start() {
      const address = await resolveContractAddress();
      if (!active) return;
      if (!address) {
        setError("No BLIND CUT contract address is configured for this network.");
        return;
      }

      const rpc = createReadProvider();
      provider = rpc;
      const client = new BlindCutClient(address, rpc, null);
      const filter = client.matchEventFilter(matchId);
      let firstBlock: number | undefined;
      let lastLogBlock: number | undefined;
      let logs: Log[] = [];
      let timer: ReturnType<typeof setTimeout> | undefined;
      let done = false;
      let reading = false;
      let failures = 0;

      const onVisible = () => {
        if (document.visibilityState === "visible") void refresh();
      };
      stopWatching = () => {
        done = true;
        clearTimeout(timer);
        document.removeEventListener("visibilitychange", onVisible);
      };

      async function refresh() {
        if (!active || done || reading) return;
        clearTimeout(timer);
        reading = true;
        try {
          const head = await rpc.getBlockNumber();
          // Sepolia state and logs share a one-block confirmation buffer. Local automining can sit at the latest transaction indefinitely.
          const snapshotBlock = config.mode === "local" ? head : Math.max(0, head - 1);
          const snapshot = await readWatchTable(client, matchId, snapshotBlock).catch(async (error: unknown) => {
            if (snapshotBlock === head || !isError(error, "CALL_EXCEPTION") || error.revert?.name !== "UnknownMatch") throw error;
            // A table opened in the latest block will be readable on the next confirmed snapshot.
            await client.getMatch(matchId, head);
            return null;
          });
          if (!active) return;
          setError(null);
          if (!snapshot) {
            failures = 0;
            return;
          }
          const completed = snapshot.match.phase === Phase.Completed;
          if (completed) stopWatching();
          setTable(snapshot);

          try {
            firstBlock ??= firstContractBlock(address, snapshotBlock);
            // Re-read the last two blocks to accommodate recent reorganizations.
            const fromBlock = lastLogBlock === undefined ? firstBlock : Math.max(firstBlock, Math.min(lastLogBlock - 1, snapshotBlock));
            const newLogs = await readWatchLogs(rpc, filter, fromBlock, snapshotBlock);
            if (!active) return;
            const updatedLogs = [...logs.filter((log) => log.blockNumber < fromBlock), ...newLogs];
            const history = watchTransactions(updatedLogs);
            const events = history.flatMap((tx) => tx.events);
            if (!events.includes("MatchCreated") || (completed && !events.includes("MatchCompleted") && !events.includes("MatchCancelled"))) {
              throw new Error("The RPC returned an incomplete event history.");
            }
            logs = updatedLogs;
            lastLogBlock = snapshotBlock;
            setTransactions(history);
            setHistoryError(false);
            failures = 0;
          } catch {
            if (!active) return;
            setHistoryError(true);
            failures += 1;
          }
        } catch (error) {
          if (!active) return;
          if (isError(error, "CALL_EXCEPTION") && error.revert?.name === "UnknownMatch") {
            setError(`Table #${id} does not exist on this contract.`);
            stopWatching();
          } else {
            setError(`Could not read table #${id} from the public RPC.`);
            failures += 1;
          }
        } finally {
          reading = false;
          if (active && !done) timer = setTimeout(refresh, nextPollDelay(WATCH_POLL_MS, failures));
        }
      }

      document.addEventListener("visibilitychange", onVisible);
      void refresh();
    }

    void start().catch(() => {
      if (active) setError("Could not start the spectator connection.");
    });
    return () => {
      active = false;
      stopWatching();
      provider?.destroy();
    };
  }, [attempt, id]);

  function retry() {
    setError(null);
    setHistoryError(false);
    setAttempt((value) => value + 1);
  }

  return { table, transactions, error, historyError, retry };
}
