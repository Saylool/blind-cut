// Game state hook: connection, match polling, private decryption, actions, tx log.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toBeHex, zeroPadValue } from "ethers";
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
import { publicDecrypt, userDecrypt, withRetry, type RetryInfo } from "./fhevm/fhe";

export type Role = "cutter" | "chooser" | "observer";
export type PeekLog = { at: number; who: string; handle: string; crate: number; ok: boolean; message: string };
export type ProofView = { handle: string; clear: number; proof: string; abi: string };

// ?autofinalize=0 keeps the Resolving screen until someone presses "Finalize round".
const AUTO_FINALIZE = new URLSearchParams(window.location.search).get("autofinalize") !== "0";

// Fallback polling. The local mock chain is cheap and fast; on Sepolia (12 s blocks, rate-limited
// public RPCs) events do the fast path and this poll is only a safety net.
const LOCAL = config.mode === "local";
const MATCH_POLL_MS = LOCAL ? 1500 : 6000;
const LOBBY_POLL_MS = LOCAL ? 4000 : 15000;
function nextDelay(base: number, failures: number): number {
  const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
  const backoff = Math.min(8, 2 ** failures);
  const jitter = LOCAL ? 1 : 0.8 + Math.random() * 0.4;
  return Math.min(60_000, Math.round(base * (hidden ? 4 : 1) * backoff * jitter));
}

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

// A completed match never changes, so its expiry lookup (a wide eth_getLogs) is cached:
// a found MatchExpired at once, "not expired" only after two lookups agree (a lagging RPC
// node can answer the first lookup before it has the closing block).
const expiryCache = new Map<string, { phase: Phase } | null>();
const expiryMisses = new Map<string, number>();

/** Was this completed match closed by an expired deadline (MatchExpired)? Cached per match. */
async function findExpiryCached(client: BlindCutClient, id: bigint, m: MatchView, rs: (RoundView | null)[]) {
  const key = `${await client.read.getAddress()}:${id}`;
  if (expiryCache.has(key)) return expiryCache.get(key)!;
  const res = await findExpiry(client, id, m, rs);
  if (res) expiryCache.set(key, res);
  else {
    const misses = (expiryMisses.get(key) ?? 0) + 1;
    expiryMisses.set(key, misses);
    if (misses >= 2) expiryCache.set(key, null);
  }
  return res;
}

async function findExpiry(client: BlindCutClient, id: bigint, m: MatchView, rs: (RoundView | null)[]): Promise<{ phase: Phase } | null> {
  try {
    const latest = await client.read.runner!.provider!.getBlockNumber();
    // toBlock "latest" is resolved by the node, not from ethers' cached block number.
    const logs = await client.read.queryFilter(client.read.filters.MatchExpired(id), Math.max(0, latest - 50000), "latest");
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

  // Shows "not ready yet, retry 2/5 in 4 s" in the busy label while a decrypt call backs off.
  const retryNote = useCallback(
    (label: string) => (i: RetryInfo) =>
      setBusy(`${label} \u2014 not ready yet, retry ${i.attempt}/${i.max} in ${Math.max(1, Math.round(i.waitMs / 1000))} s`),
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

  const refresh = useCallback(async (): Promise<boolean> => {
    if (!client || matchId === null) return true;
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
      if (m.phase === Phase.Completed) setExpiredInfo(await findExpiryCached(client, matchId, m, rs));
      else setExpiredInfo(null);
      // commit match and rounds together so the UI never sees a phase without its round
      setRounds(rs);
      setMatch(m);
      return true;
    } catch (e) {
      setError(`Read match #${matchId}: ${(e as Error).message}`);
      return false;
    }
  }, [client, matchId]);

  // Lobby counter: slow, and slower again while the tab is hidden.
  useEffect(() => {
    if (!client) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const poll = async () => {
      await client.nextMatchId().then(setNextMatchId).catch(() => {});
      if (!stopped) timer = setTimeout(poll, nextDelay(LOBBY_POLL_MS, 0));
    };
    poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [client]);

  // Match refresh: contract events for this match (matchId is the first indexed topic of
  // every match event) trigger an immediate read; a jittered fallback poll covers anything
  // missed, slows down while the tab is hidden and backs off after read errors.
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    if (!client || matchId === null) return;
    let stopped = false;
    let inFlight = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      clearTimeout(timer);
      if (stopped) return;
      if (!inFlight) {
        inFlight = true;
        const ok = await refreshRef.current();
        inFlight = false;
        failures = ok ? 0 : failures + 1;
      }
      if (!stopped) timer = setTimeout(tick, nextDelay(MATCH_POLL_MS, failures));
    };
    tick();

    const provider = client.read.runner?.provider;
    const filter = { address: contractAddress, topics: [null, zeroPadValue(toBeHex(matchId), 32)] };
    const onEvent = () => void tick();
    provider?.on(filter, onEvent).catch(() => {});
    const onVisible = () => document.visibilityState === "visible" && void tick();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      provider?.off(filter, onEvent).catch(() => {});
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [client, matchId, contractAddress]);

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
      const label = "Lifting your lids (userDecrypt)";
      const res = await withRetry("Reading your crates", () => userDecrypt(session!.signer, contractAddress, handles), retryNote(label));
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
        const p = await withRetry("Public decryption of the outcome", () => publicDecrypt(r.outcomeHandle), retryNote("Finalizing the round (publicDecrypt + checkSignatures)"));
        setProofs((prev) => ({ ...prev, [ri]: { handle: r.outcomeHandle, clear: Number(p.clearValue), proof: p.decryptionProof, abi: p.abiEncodedClearValues } }));
        pushTx(await client!.finalizeRound(matchId!, Number(p.clearValue), p.decryptionProof, pushTx));
        await refresh();
      }),
    [rounds, client, matchId, pushTx, refresh, run, retryNote],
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
        withRetry("Outcome proof", () => publicDecrypt(r.outcomeHandle))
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
