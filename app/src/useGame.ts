// Game state hook: connection, match polling, private decryption, actions, tx log.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { connect, type Session } from "./chain";
import { config, resolveContractAddress } from "./config";
import {
  BlindCutClient,
  blindCutInterface,
  CHOOSER_SLOTS,
  CUTTER_SLOTS,
  Phase,
  isZeroHandle,
  type MatchView,
  type RoundView,
  type TxRecord,
} from "./contract/client";
import { publicDecrypt, userDecrypt } from "./fhevm/fhe";

export type Role = "cutter" | "chooser" | "observer";
export type PeekLog = { at: number; who: string; handle: string; crate: number; ok: boolean; message: string };
export type ProofView = { handle: string; clear: number; proof: string; abi: string };

// ?autofinalize=0 keeps the Resolving screen until someone presses "Finalize round".
const AUTO_FINALIZE = new URLSearchParams(window.location.search).get("autofinalize") !== "0";

const sameAddr = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

function readMatchParam(): bigint | null {
  const m = new URLSearchParams(window.location.search).get("match");
  return m && /^\d+$/.test(m) ? BigInt(m) : null;
}
function writeMatchParam(id: bigint | null) {
  const u = new URL(window.location.href);
  if (id === null) u.searchParams.delete("match");
  else u.searchParams.set("match", id.toString());
  window.history.replaceState(null, "", u.toString());
}

const ERROR_TEXT: Record<string, string> = {
  TurnExpired: "Too late: the deadline for this phase has passed. The waiting player can now claim the timeout.",
  TimeoutNotReached: "The deadline has not passed yet, so there is no timeout to claim.",
  WrongPlayer: "This wallet is not allowed to make this move.",
  WrongPhase: "The match has already moved to another phase. The view will refresh.",
  InvalidSplit: "A split must put exactly 3 crates in Box X.",
  UnknownMatch: "There is no match with this ID.",
  InvalidOutcome: "The outcome value is out of range.",
  InvalidKMSSignatures: "The public decryption proof did not verify on-chain.",
  InvalidRound: "Unknown round.",
};
/** Turn a contract revert into a readable sentence (custom errors come from the ABI). */
export function explainError(e: unknown): string | null {
  const err = e as { revert?: { name?: string }; data?: string; info?: { error?: { data?: string } } };
  let name = err?.revert?.name;
  if (!name) {
    const data = err?.data ?? err?.info?.error?.data;
    if (typeof data === "string" && data.startsWith("0x")) {
      try {
        name = blindCutInterface.parseError(data)?.name;
      } catch {
        /* not ours */
      }
    }
  }
  if (!name) {
    const m = String((e as Error)?.message ?? "").match(/\b(TurnExpired|TimeoutNotReached|WrongPlayer|WrongPhase|InvalidSplit|UnknownMatch|InvalidOutcome|InvalidKMSSignatures|InvalidRound)\b/);
    name = m?.[1];
  }
  return name ? `${name} \u2014 ${ERROR_TEXT[name] ?? "reverted"}` : null;
}

/** Was this completed match closed by an expired deadline (MatchExpired)? */
async function findExpiry(client: BlindCutClient, id: bigint, m: MatchView, rs: (RoundView | null)[]): Promise<{ phase: Phase } | null> {
  try {
    const latest = await client.read.runner!.provider!.getBlockNumber();
    const logs = await client.read.queryFilter(client.read.filters.MatchExpired(id), Math.max(0, latest - 50000), latest);
    const last = logs[logs.length - 1] as { args?: unknown[] } | undefined;
    if (last?.args) return { phase: Number(last.args[1]) as Phase };
    if (logs.length === 0) return null;
  } catch {
    /* RPC may limit log ranges: fall back to inference from state */
  }
  const r = rs[m.roundIndex];
  if (r && !r.finalized) return { phase: Phase.Resolving };
  if (m.roundIndex === 0 && rs[0]?.finalized) return { phase: Phase.BetweenRounds };
  return null;
}

export function roleIn(m: MatchView, roundIndex: number, me: string): Role {
  // Round 1: A cuts, B chooses. Round 2: roles swap.
  const cutter = roundIndex === 0 ? m.playerA : m.playerB;
  const chooser = roundIndex === 0 ? m.playerB : m.playerA;
  if (sameAddr(cutter, me)) return "cutter";
  if (sameAddr(chooser, me)) return "chooser";
  return "observer";
}
export const visibleSlots = (r: Role) => (r === "cutter" ? CUTTER_SLOTS : r === "chooser" ? CHOOSER_SLOTS : []);

export function useGame() {
  const [session, setSession] = useState<Session | null>(null);
  const [contractAddress, setContractAddress] = useState<string>("");
  const [matchId, setMatchId] = useState<bigint | null>(readMatchParam());
  const [match, setMatch] = useState<MatchView | null>(null);
  const [rounds, setRounds] = useState<(RoundView | null)[]>([null, null]);
  const [clear, setClear] = useState<Record<string, number>>({}); // handle -> grade (my private view)
  const [proofs, setProofs] = useState<Record<number, ProofView>>({});
  const [txs, setTxs] = useState<TxRecord[]>([]);
  const [peeks, setPeeks] = useState<PeekLog[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Wallet/connection problems are a state of the page, not an error banner.
  const [connectError, setConnectError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  // Deadlines are compared against block time. chainOffset tracks how far the chain clock
  // runs ahead of the wall clock (e.g. evm_increaseTime on the local node; ~0 on Sepolia).
  const chainOffset = useRef(0);
  const [expiredInfo, setExpiredInfo] = useState<{ phase: Phase } | null>(null);
  const [nextMatchId, setNextMatchId] = useState<bigint | null>(null);
  const autoFinalizeFor = useRef<string | null>(null);

  const client = useMemo(
    () => (session && contractAddress ? new BlindCutClient(contractAddress, session.readProvider, session.signer) : null),
    [session, contractAddress],
  );

  useEffect(() => {
    resolveContractAddress().then(setContractAddress);
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000 + chainOffset.current)), 1000);
    return () => clearInterval(t);
  }, []);

  const pushTx = useCallback((rec: TxRecord) => {
    setTxs((prev) => {
      const i = prev.findIndex((p) => p.hash === rec.hash);
      if (i >= 0) {
        const copy = prev.slice();
        copy[i] = { ...rec };
        return copy;
      }
      return [{ ...rec }, ...prev];
    });
  }, []);

  const run = useCallback(
    async <T,>(label: string, fn: () => Promise<T>): Promise<T | undefined> => {
      setBusy(label);
      setError(null);
      try {
        return await fn();
      } catch (e) {
        const err = e as { shortMessage?: string; reason?: string; message?: string };
        setError(`${label}: ${explainError(e) ?? err.reason ?? err.shortMessage ?? err.message ?? String(e)}`);
        return undefined;
      } finally {
        setBusy(null);
      }
    },
    [],
  );

  const doConnect = useCallback(async () => {
    setConnecting(true);
    setConnectError(null);
    try {
      setSession(await connect());
    } catch (e) {
      const err = e as { shortMessage?: string; message?: string };
      setConnectError(err.shortMessage ?? err.message ?? String(e));
    } finally {
      setConnecting(false);
    }
  }, []);

  // auto-connect once in local mode (dev accounts are unlocked on the node)
  const autoTried = useRef(false);
  useEffect(() => {
    if (config.mode === "local" && !session && !autoTried.current) {
      autoTried.current = true;
      doConnect();
    }
  }, [doConnect, session]);

  const refresh = useCallback(async () => {
    if (!client || matchId === null) return;
    try {
      const m = await client.getMatch(matchId);
      let rs: (RoundView | null)[] = [null, null];
      // A completed match with no player B was a cancelled or expired lobby: nothing was dealt.
      if (m.phase !== Phase.WaitingForOpponent && !/^0x0{40}$/i.test(m.playerB)) {
        const r0 = await client.getRound(matchId, 0);
        const r1 = m.roundIndex >= 1 ? await client.getRound(matchId, 1) : null;
        rs = [r0, r1];
      }
      const blk = await session!.readProvider.getBlock("latest");
      if (blk) {
        const ahead = blk.timestamp - Date.now() / 1000;
        if (ahead > chainOffset.current) chainOffset.current = ahead;
        setNow(Math.floor(Date.now() / 1000 + chainOffset.current));
      }
      if (m.phase === Phase.Completed) setExpiredInfo(await findExpiry(client, matchId, m, rs));
      else setExpiredInfo(null);
      // commit match and rounds together so the UI never sees a phase without its round
      setRounds(rs);
      setMatch(m);
    } catch (e) {
      setError(`Read match #${matchId}: ${(e as Error).message}`);
    }
  }, [client, matchId]);

  useEffect(() => {
    if (!client) return;
    const poll = () => client.nextMatchId().then(setNextMatchId).catch(() => {});
    poll();
    const t = setInterval(poll, 4000);
    return () => clearInterval(t);
  }, [client]);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 1500);
    return () => clearInterval(t);
  }, [refresh]);

  const me = session?.address ?? "";
  const roundIndex = match?.roundIndex ?? 0;
  const round = rounds[roundIndex] ?? null;
  const role: Role = match && me ? roleIn(match, roundIndex, me) : "observer";

  // ---------- actions ----------
  const createMatch = () =>
    run("Opening a table (createMatch)", async () => {
      const { id, rec } = await client!.createMatch(pushTx);
      pushTx(rec);
      setMatchId(id);
      writeMatchParam(id);
    });

  const openMatch = (id: bigint) => {
    setMatch(null);
    setRounds([null, null]);
    setMatchId(id);
    writeMatchParam(id);
  };

  const joinMatch = (id: bigint) =>
    run("Joining and dealing (joinAndDeal)", async () => {
      openMatch(id);
      pushTx(await client!.joinAndDeal(id, pushTx));
      await refresh();
    });

  const leaveMatch = () => {
    setMatchId(null);
    setMatch(null);
    setRounds([null, null]);
    setClear({});
    setProofs({});
    writeMatchParam(null);
  };

  const cancelMatch = () => run("Cancelling the table (cancelMatch)", async () => pushTx(await client!.cancelMatch(matchId!, pushTx)));

  const inspect = (ri: number = roundIndex) =>
    run("Lifting your lids (userDecrypt)", async () => {
      const r = rounds[ri];
      if (!r || !match) throw new Error("No round dealt yet");
      const slots = visibleSlots(roleIn(match, ri, me));
      const handles = slots.map((s) => r.crates[s]).filter((h) => !isZeroHandle(h));
      const res = await userDecrypt(session!.signer, contractAddress, handles);
      setClear((prev) => {
        const next = { ...prev };
        for (const [h, v] of Object.entries(res)) next[h] = Number(v);
        return next;
      });
    });

  const submitSplit = (mask: number) =>
    run("Locking the split (submitSplit)", async () => {
      pushTx(await client!.submitSplit(matchId!, mask, pushTx));
      await refresh();
    });

  const finalize = useCallback(
    (ri: number) =>
      run("Finalizing the round (publicDecrypt + checkSignatures)", async () => {
        const r = rounds[ri];
        if (!r || isZeroHandle(r.outcomeHandle)) throw new Error("Outcome handle not ready");
        const p = await publicDecrypt(r.outcomeHandle);
        setProofs((prev) => ({ ...prev, [ri]: { handle: r.outcomeHandle, clear: Number(p.clearValue), proof: p.decryptionProof, abi: p.abiEncodedClearValues } }));
        pushTx(await client!.finalizeRound(matchId!, Number(p.clearValue), p.decryptionProof, pushTx));
        await refresh();
      }),
    [rounds, client, matchId, pushTx, refresh, run],
  );

  const chooseLot = (pickBoxX: boolean) =>
    run(`Taking Box ${pickBoxX ? "X" : "Y"} (chooseLot)`, async () => {
      pushTx(await client!.chooseLot(matchId!, pickBoxX, pushTx));
      if (AUTO_FINALIZE) autoFinalizeFor.current = `${matchId}:${roundIndex}`;
      await refresh();
    });

  // The chooser's window settles automatically once the outcome handle exists
  // (finalizeRound is permissionless; the other window can also press the button).
  useEffect(() => {
    if (!match || match.phase !== Phase.Resolving || busy) return;
    const key = `${matchId}:${match.roundIndex}`;
    if (autoFinalizeFor.current !== key) return;
    const r = rounds[match.roundIndex];
    if (!r || isZeroHandle(r.outcomeHandle)) return;
    autoFinalizeFor.current = null;
    finalize(match.roundIndex);
  }, [match, rounds, busy, matchId, finalize]);

  // Fetch the public proof for display in already-finalized rounds (read-only, no tx).
  useEffect(() => {
    rounds.forEach((r, i) => {
      if (r && r.finalized && !r.timedOut && !isZeroHandle(r.outcomeHandle) && !proofs[i]) {
        publicDecrypt(r.outcomeHandle)
          .then((p) =>
            setProofs((prev) =>
              prev[i] ? prev : { ...prev, [i]: { handle: r.outcomeHandle, clear: Number(p.clearValue), proof: p.decryptionProof, abi: p.abiEncodedClearValues } },
            ),
          )
          .catch(() => {});
      }
    });
  }, [rounds, proofs]);

  const startRound2 = () =>
    run("Dealing round 2 (startRound2)", async () => {
      pushTx(await client!.startRound2(matchId!, pushTx));
      await refresh();
    });

  const claimTimeout = () =>
    run("Claiming the timeout (claimTimeout)", async () => {
      pushTx(await client!.claimTimeout(matchId!, pushTx));
      await refresh();
    });

  /** Negative ACL proof: try to userDecrypt a crate this wallet was never granted. */
  const peek = (crate: number, ri: number = roundIndex) =>
    run("Trying to open a crate that is not yours", async () => {
      const r = rounds[ri];
      if (!r) throw new Error("No round dealt yet");
      const handle = r.crates[crate];
      try {
        const res = await userDecrypt(session!.signer, contractAddress, [handle]);
        setPeeks((p) => [{ at: Date.now(), who: me, handle, crate, ok: true, message: `decrypted ${Object.values(res)[0]} (this crate IS yours)` }, ...p]);
      } catch (e) {
        const msg = (e as Error).message ?? String(e);
        setPeeks((p) => [{ at: Date.now(), who: me, handle, crate, ok: false, message: msg }, ...p]);
      }
    });

  return {
    session,
    contractAddress,
    setContractAddress,
    matchId,
    match,
    rounds,
    round,
    roundIndex,
    role,
    me,
    clear,
    proofs,
    txs,
    peeks,
    busy,
    error,
    setError,
    connectError,
    connecting,
    now,
    expiredInfo,
    nextMatchId,
    actions: { doConnect, createMatch, joinMatch, openMatch, leaveMatch, cancelMatch, inspect, submitSplit, chooseLot, finalize, startRound2, claimTimeout, peek, refresh },
  };
}

export type Game = ReturnType<typeof useGame>;
