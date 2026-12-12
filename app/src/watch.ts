import type { Filter, Log, Provider } from "ethers";
import { BlindCutClient, blindCutInterface, isZeroHandle, type MatchView, type RoundView } from "./contract/client";

const ALL_LOTS_MASK = 0b111111;
const OUTCOMES = ["Tie", "Cutter", "Chooser"] as const;

export function watchRound(round: RoundView, index: number) {
  // The stored pick defaults to false (Box Y). Only a computed outcome proves a pick was made.
  const picked: "X" | "Y" | null = isZeroHandle(round.outcomeHandle) ? null : round.chooserPickedBoxX ? "X" : "Y";
  return {
    index,
    boxXMask: round.boxXMask || null,
    boxYMask: round.boxXMask ? round.boxXMask ^ ALL_LOTS_MASK : null,
    picked,
    outcome: round.finalized ? OUTCOMES[round.clearOutcome] ?? null : null,
    timedOut: round.timedOut,
  };
}

export type WatchRound = ReturnType<typeof watchRound>;

export async function readWatchTable(client: BlindCutClient, id: bigint, blockNumber: number) {
  const match = await client.getMatch(id, blockNumber);
  if (isZeroHandle(match.playerB)) return { match, rounds: [] };
  const indices = match.roundIndex === 0 ? [0] : [0, 1];
  const dealt = await Promise.all(indices.map((index) => client.getRound(id, index, blockNumber)));
  return { match, rounds: dealt.map(watchRound) };
}

export type WatchTable = Awaited<ReturnType<typeof readWatchTable>>;

const EVENT_LABEL = {
  MatchCreated: "Table opened",
  MatchCancelled: "Table closed",
  MatchExpired: "Deadline expired",
  RoundDealt: "Crates dealt",
  SplitSubmitted: "Split locked",
  LotChosen: "Box taken",
  RoundResolved: "Result verified",
  RoundTimedOut: "Round forfeited",
  MatchCompleted: "Match completed",
} as const;
type WatchEvent = keyof typeof EVENT_LABEL;
export type WatchTx = { hash: string; blockNumber: number; events: WatchEvent[] };

export function watchTransactions(logs: readonly Log[]): WatchTx[] {
  const transactions = new Map<string, WatchTx>();
  const sorted = [...logs].sort((a, b) => a.blockNumber - b.blockNumber || a.index - b.index);
  for (const log of sorted) {
    if (log.removed) continue;
    const name = blindCutInterface.parseLog(log)?.name;
    if (!name || !Object.hasOwn(EVENT_LABEL, name)) continue;
    const event = name as WatchEvent;
    const tx = transactions.get(log.transactionHash);
    if (tx) tx.events.push(event);
    else transactions.set(log.transactionHash, { hash: log.transactionHash, blockNumber: log.blockNumber, events: [event] });
  }
  return Array.from(transactions.values());
}

export function watchTxLabel(tx: WatchTx): string {
  return tx.events.map((event) => EVENT_LABEL[event]).join(" · ");
}

export function finalWatchResult(match: MatchView, transactions: readonly WatchTx[]): string {
  const expired = transactions.some((tx) => tx.events.includes("MatchExpired"));
  if (isZeroHandle(match.playerB)) return expired ? "Table expired before play" : "Table closed before play";
  const result = match.scoreA === match.scoreB ? "Match tied" : match.scoreA > match.scoreB ? "Player A wins" : "Player B wins";
  return expired ? `${result} (ended by expired deadline)` : result;
}

export async function readWatchLogs(provider: Provider, filter: Filter, fromBlock: number, toBlock: number): Promise<Log[]> {
  if (fromBlock > toBlock) return [];
  try {
    return await provider.getLogs({ ...filter, fromBlock, toBlock });
  } catch (error) {
    // Some public RPCs cap the block range of eth_getLogs. Split that range only when rejected for size.
    if (fromBlock === toBlock || !/block.*range|range.*block|too many blocks|query returned more|response size/i.test(String(error))) throw error;
    const middle = Math.floor((fromBlock + toBlock) / 2);
    const earlier = await readWatchLogs(provider, filter, fromBlock, middle);
    const later = await readWatchLogs(provider, filter, middle + 1, toBlock);
    return [...earlier, ...later];
  }
}
