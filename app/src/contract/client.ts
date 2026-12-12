// Typed BlindCut contract client. All ABI knowledge lives here; the UI only sees
// MatchView / RoundView. The ABI JSON (./BlindCut.json) is synced from
// ../contracts/abi/BlindCut.json by scripts/sync-abi.mjs.
import { Contract, Interface, toBeHex, zeroPadValue, type Filter, type Provider, type Signer, type TransactionReceipt, type Result } from "ethers";
import abiJson from "./BlindCut.json";

export const blindCutInterface = new Interface(abiJson as never);

export enum Phase {
  WaitingForOpponent = 0,
  SplitPending = 1,
  ChoosePending = 2,
  Resolving = 3,
  BetweenRounds = 4,
  Completed = 5,
}
export const PHASE_LABEL: Record<Phase, string> = {
  [Phase.WaitingForOpponent]: "Waiting for opponent",
  [Phase.SplitPending]: "Cutter is splitting",
  [Phase.ChoosePending]: "Chooser is picking",
  [Phase.Resolving]: "Resolving (public proof)",
  [Phase.BetweenRounds]: "Between rounds",
  [Phase.Completed]: "Match complete",
};

/** 0 = tie, 1 = cutter wins, 2 = chooser wins */
export type Outcome = 0 | 1 | 2;

export type MatchView = {
  id: bigint;
  playerA: string;
  playerB: string;
  cutter: string;
  chooser: string;
  phase: Phase;
  roundIndex: number;
  scoreA: number;
  scoreB: number;
  turnDeadline: number;
};

export type RoundView = {
  crates: string[]; // 6 bytes32 handles
  outcomeHandle: string;
  boxXMask: number;
  chooserPickedBoxX: boolean;
  finalized: boolean;
  timedOut: boolean;
  clearOutcome: number;
};

export type TxRecord = { label: string; hash: string; blockNumber?: number; gasUsed?: bigint; status: "pending" | "ok" | "failed"; at: number };

const ZERO32 = "0x" + "0".repeat(64);

function pick<T>(r: Result, name: string, idx: number): T {
  try {
    const v = r.getValue(name);
    if (v !== undefined) return v as T;
  } catch {
    /* unnamed */
  }
  return r[idx] as T;
}

export class BlindCutClient {
  readonly read: Contract;
  readonly write: Contract | null;
  constructor(public readonly address: string, readProvider: Provider, signer: Signer | null) {
    this.read = new Contract(address, blindCutInterface, readProvider);
    this.write = signer ? new Contract(address, blindCutInterface, signer) : null;
  }

  async nextMatchId(): Promise<bigint> {
    return BigInt(await this.read.nextMatchId());
  }

  matchEventFilter(id: bigint): Filter {
    // Every BlindCut event has matchId as the first indexed parameter.
    return { address: this.address, topics: [null, zeroPadValue(toBeHex(id), 32)] };
  }

  async getMatch(id: bigint, blockTag?: number): Promise<MatchView> {
    const raw: Result = await this.read.getMatch(id, { blockTag });
    // Support both a tuple return (named outputs) and a single struct return.
    const r: Result = raw.length === 1 && typeof raw[0] === "object" && raw[0] !== null && "length" in raw[0] ? (raw[0] as Result) : raw;
    return {
      id,
      playerA: pick<string>(r, "playerA", 0),
      playerB: pick<string>(r, "playerB", 1),
      cutter: pick<string>(r, "cutter", 2),
      chooser: pick<string>(r, "chooser", 3),
      phase: Number(pick<bigint>(r, "phase", 4)) as Phase,
      roundIndex: Number(pick<bigint>(r, "roundIndex", 5)),
      scoreA: Number(pick<bigint>(r, "scoreA", 6)),
      scoreB: Number(pick<bigint>(r, "scoreB", 7)),
      turnDeadline: Number(pick<bigint>(r, "turnDeadline", 8)),
    };
  }

  async getRound(id: bigint, roundIndex: number, blockTag?: number): Promise<RoundView> {
    const raw: Result = await this.read.getRoundHandles(id, roundIndex, { blockTag });
    const r: Result = raw;
    const crates = Array.from(pick<Result>(r, "crates", 0) as unknown as string[]).map(String);
    return {
      crates,
      outcomeHandle: String(pick<string>(r, "outcomeHandle", 1) ?? ZERO32),
      boxXMask: Number(pick<bigint>(r, "boxXMask", 2)),
      chooserPickedBoxX: Boolean(pick<boolean>(r, "chooserPickedBoxX", 3)),
      finalized: Boolean(pick<boolean>(r, "finalized", 4)),
      timedOut: Boolean(pick<boolean>(r, "timedOut", 5)),
      clearOutcome: Number(pick<bigint>(r, "clearOutcome", 6)),
    };
  }

  private async send(label: string, fn: string, args: unknown[], onSent?: (t: TxRecord) => void): Promise<{ rec: TxRecord; receipt: TransactionReceipt }> {
    if (!this.write) throw new Error("Not connected");
    const tx = await this.write.getFunction(fn).send(...args);
    const rec: TxRecord = { label, hash: tx.hash, status: "pending", at: Date.now() };
    onSent?.(rec);
    const receipt = await tx.wait();
    if (!receipt) throw new Error(`${label}: no receipt`);
    rec.status = receipt.status === 1 ? "ok" : "failed";
    rec.blockNumber = receipt.blockNumber;
    rec.gasUsed = receipt.gasUsed;
    return { rec, receipt };
  }

  async createMatch(onSent?: (t: TxRecord) => void): Promise<{ id: bigint; rec: TxRecord }> {
    const { rec, receipt } = await this.send("createMatch", "createMatch", [], onSent);
    for (const log of receipt.logs) {
      try {
        const parsed = blindCutInterface.parseLog(log);
        if (parsed?.name === "MatchCreated") return { id: BigInt(parsed.args[0]), rec };
      } catch {
        /* other contract */
      }
    }
    throw new Error("MatchCreated event not found");
  }
  joinAndDeal(id: bigint, onSent?: (t: TxRecord) => void) {
    return this.send("joinAndDeal", "joinAndDeal", [id], onSent).then((x) => x.rec);
  }
  cancelMatch(id: bigint, onSent?: (t: TxRecord) => void) {
    return this.send("cancelMatch", "cancelMatch", [id], onSent).then((x) => x.rec);
  }
  submitSplit(id: bigint, boxXMask: number, onSent?: (t: TxRecord) => void) {
    return this.send("submitSplit", "submitSplit", [id, boxXMask], onSent).then((x) => x.rec);
  }
  chooseLot(id: bigint, pickBoxX: boolean, onSent?: (t: TxRecord) => void) {
    return this.send("chooseLot", "chooseLot", [id, pickBoxX], onSent).then((x) => x.rec);
  }
  finalizeRound(id: bigint, clearOutcome: number, proof: string, onSent?: (t: TxRecord) => void) {
    return this.send("finalizeRound", "finalizeRound", [id, clearOutcome, proof], onSent).then((x) => x.rec);
  }
  startRound2(id: bigint, onSent?: (t: TxRecord) => void) {
    return this.send("startRound2", "startRound2", [id], onSent).then((x) => x.rec);
  }
  claimTimeout(id: bigint, onSent?: (t: TxRecord) => void) {
    return this.send("claimTimeout", "claimTimeout", [id], onSent).then((x) => x.rec);
  }
}

// ---- pure helpers (mirrors the contract's plain-Solidity logic) ----
export const CUTTER_SLOTS = [0, 1, 2];
export const CHOOSER_SLOTS = [3, 4, 5];
export const popcount6 = (m: number) => [0, 1, 2, 3, 4, 5].filter((i) => (m >> i) & 1).length;
export const maskToIdx = (m: number) => [0, 1, 2, 3, 4, 5].filter((i) => (m >> i) & 1);
export const idxToMask = (idx: number[]) => idx.reduce((m, i) => m | (1 << i), 0);
export const median3 = (a: number, b: number, c: number) => [a, b, c].sort((x, y) => x - y)[1];
export const isZeroHandle = (h: string) => !h || /^0x0*$/.test(h);
