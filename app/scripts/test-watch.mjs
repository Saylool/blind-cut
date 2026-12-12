// Run with npm run test:watch. Vite loads the app's TypeScript and ABI.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const vite = await createServer({
  root: fileURLToPath(new URL("../", import.meta.url)),
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, watch: null },
});
after(() => vite.close());
const { BlindCutClient, Phase, blindCutInterface } = await vite.ssrLoadModule("/src/contract/client.ts");
const { finalWatchResult, readWatchLogs, readWatchTable, watchRound, watchTransactions, watchTxLabel } = await vite.ssrLoadModule("/src/watch.ts");

const zeroHandle = `0x${"00".repeat(32)}`;
const chosenHandle = `0x${"aa".repeat(32)}`;
const addressA = `0x${"11".repeat(20)}`;
const addressB = `0x${"22".repeat(20)}`;
const contractAddress = `0x${"33".repeat(20)}`;
const zeroAddress = `0x${"00".repeat(20)}`;
const round = (overrides = {}) => ({
  crates: Array(6).fill(chosenHandle),
  outcomeHandle: zeroHandle,
  boxXMask: 0,
  chooserPickedBoxX: false,
  finalized: false,
  timedOut: false,
  clearOutcome: 0,
  ...overrides,
});

test("maps split masks, real picks, public outcomes, and forfeits without exposing handles", () => {
  assert.deepEqual(watchRound(round({ boxXMask: 0b010101 }), 0), {
    index: 0, boxXMask: 0b010101, boxYMask: 0b101010, picked: null, outcome: null, timedOut: false,
  });
  assert.equal(watchRound(round({ outcomeHandle: chosenHandle }), 0).picked, "Y");
  assert.equal(watchRound(round({ outcomeHandle: chosenHandle, chooserPickedBoxX: true }), 0).picked, "X");
  assert.equal(watchRound(round({ finalized: true }), 0).outcome, "Tie");
  const missedSplit = watchRound(round({ finalized: true, timedOut: true, clearOutcome: 2 }), 0);
  assert.equal(missedSplit.outcome, "Chooser");
  assert.equal(missedSplit.boxXMask, null);
  assert.equal(missedSplit.timedOut, true);
  const missedChoice = watchRound(round({ boxXMask: 7, finalized: true, timedOut: true, clearOutcome: 1 }), 1);
  assert.equal(missedChoice.outcome, "Cutter");
  assert.equal(missedChoice.picked, null);
});

test("reads both rounds at one block and skips undealt rounds for a closed lobby", async () => {
  const calls = [];
  const match = (playerB) => ({ id: 7n, playerA: addressA, playerB, phase: Phase.Completed, roundIndex: 1, scoreA: 1, scoreB: 0 });
  const client = {
    async getMatch(id, block) {
      calls.push([id, block]);
      return match(addressB);
    },
    async getRound(id, index, block) {
      calls.push([id, block, index]);
      return round({ finalized: index === 0, clearOutcome: 1 });
    },
  };
  const table = await readWatchTable(client, 7n, 1234);
  assert.deepEqual(calls, [[7n, 1234], [7n, 1234, 0], [7n, 1234, 1]]);
  assert.deepEqual(table.rounds.map((entry) => entry.outcome), ["Cutter", null]);
  assert.equal(finalWatchResult(table.match, []), "Player A wins");
  assert.equal(finalWatchResult({ ...table.match, scoreA: 0, scoreB: 1 }, []), "Player B wins");
  assert.equal(finalWatchResult({ ...table.match, scoreB: 1 }, []), "Match tied");
  const cancelled = await readWatchTable({ getMatch: async () => match(zeroAddress) }, 7n, 1234);
  assert.deepEqual(cancelled.rounds, []);
  assert.equal(finalWatchResult(cancelled.match, []), "Table closed before play");
  assert.equal(finalWatchResult(cancelled.match, [{ events: ["MatchExpired", "MatchCancelled"] }]), "Table expired before play");
});

test("reads a public snapshot through the ABI with a signer-free contract client", async () => {
  const rpc = {
    async call(tx) {
      assert.equal(tx.to, contractAddress);
      assert.equal(tx.blockTag, 1234);
      const { name, args } = blindCutInterface.parseTransaction(tx);
      assert.equal(args[0], 7n);
      if (name === "getMatch") {
        return blindCutInterface.encodeFunctionResult(name, [[addressA, addressB, addressA, addressB, Phase.Resolving, 0, 0, 0, 100]]);
      }
      assert.equal(name, "getRoundHandles");
      assert.equal(args[1], 0n);
      return blindCutInterface.encodeFunctionResult(name, [Array(6).fill(chosenHandle), chosenHandle, 7, false, false, false, 0]);
    },
  };
  const client = new BlindCutClient(contractAddress, rpc, null);
  assert.equal(client.write, null);
  const snapshot = await readWatchTable(client, 7n, 1234);
  assert.equal(snapshot.match.phase, Phase.Resolving);
  assert.equal(snapshot.rounds[0].picked, "Y");
  assert.equal(snapshot.rounds[0].outcome, null);
});

test("labels the result of a joined match that ended by an expired deadline", () => {
  const match = { playerB: addressB, scoreA: 1, scoreB: 0 };
  const history = [{ events: ["MatchExpired", "MatchCompleted"] }];
  assert.equal(finalWatchResult(match, history), "Player A wins (ended by expired deadline)");
  assert.equal(finalWatchResult({ ...match, scoreB: 1 }, history), "Match tied (ended by expired deadline)");
});

test("decodes ABI events in chain order and groups the closing events by transaction", () => {
  const log = (event, args, transactionHash, blockNumber, index) => ({
    ...blindCutInterface.encodeEventLog(event, args), transactionHash, blockNumber, index,
  });
  const closingTx = `0x${"55".repeat(32)}`;
  const transactions = watchTransactions([
    log("MatchCompleted", [7n, addressA, 1, 0], closingTx, 18, 4),
    log("MatchCreated", [7n, addressA], `0x${"44".repeat(32)}`, 10, 1),
    log("RoundResolved", [7n, 1, 1], closingTx, 18, 3),
  ]);
  assert.equal(transactions.length, 2);
  assert.equal(transactions[0].blockNumber, 10);
  assert.equal(transactions[1].hash, closingTx);
  assert.equal(watchTxLabel(transactions[1]), "Result verified · Match completed");
});

test("keeps the contract and match filter when an RPC requires shorter log ranges", async () => {
  const client = new BlindCutClient(contractAddress, null, null);
  const filter = client.matchEventFilter(7n);
  assert.equal(filter.address, contractAddress);
  assert.deepEqual(filter.topics, [null, `0x${"0".repeat(63)}7`]);
  const rangeErrors = [
    new Error("Exceeded maximum block range"),
    { message: "Limit exceeded" },
    { code: -32600, message: "Invalid request" },
    { code: "UNKNOWN_ERROR", info: { error: { code: -32005, message: "Request rejected" } } },
  ];
  for (const error of rangeErrors) {
    const provider = {
      async getLogs({ fromBlock, toBlock, address, topics }) {
        assert.equal(address, filter.address);
        assert.deepEqual(topics, filter.topics);
        if (toBlock - fromBlock > 1) throw error;
        return [{ blockNumber: fromBlock }, { blockNumber: toBlock }];
      },
    };
    assert.deepEqual((await readWatchLogs(provider, filter, 10, 13)).map((entry) => entry.blockNumber), [10, 11, 12, 13]);
  }
  await assert.rejects(readWatchLogs({ getLogs: async () => { throw new Error("rate limited"); } }, filter, 10, 13), /rate limited/);
});

test("scans history in contiguous windows of at most 50,000 blocks before any RPC rejection", async () => {
  const calls = [];
  const provider = {
    async getLogs({ fromBlock, toBlock }) {
      calls.push([fromBlock, toBlock]);
      return [{ blockNumber: fromBlock }];
    },
  };
  const logs = await readWatchLogs(provider, {}, 10, 100_010);
  assert.deepEqual(calls, [[10, 50_009], [50_010, 100_009], [100_010, 100_010]]);
  assert.deepEqual(logs.map((entry) => entry.blockNumber), [10, 50_010, 100_010]);
});
