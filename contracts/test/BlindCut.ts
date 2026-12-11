import { rejects } from "node:assert/strict";
import { createHash } from "node:crypto";
import { FhevmType } from "@fhevm/hardhat-plugin";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import type { ContractTransactionResponse } from "ethers";
import { ethers, fhevm, network } from "hardhat";
import type { BlindCut } from "../types";

enum Phase {
  WaitingForOpponent,
  SplitPending,
  ChoosePending,
  Resolving,
  BetweenRounds,
  Completed,
}

const SPLITS = Array.from({ length: 64 }, (_, mask) => mask).filter(
  (mask) => mask.toString(2).replaceAll("0", "").length === 3,
);
const userDenied = /User .* is not authorized to user decrypt handle/;
const publicDenied = /not allowed for public decryption/;

function expectFields<T extends object>(actual: T, expected: Partial<T>) {
  for (const [name, value] of Object.entries(expected)) {
    expect(actual[name as keyof T], name).to.equal(value);
  }
}

async function mined(tx: ContractTransactionResponse, label?: string) {
  const receipt = await tx.wait();
  if (!receipt) throw new Error("Missing transaction receipt");
  if (label) {
    const { globalHCU, maxHCUDepth } = fhevm.computeTransactionHCU(receipt);
    console.log(`    ${label}: gas=${receipt.gasUsed}, HCU=${globalHCU}, depth=${maxHCUDepth}`);
  }
  return receipt;
}

async function deployGame() {
  const [alice, bob, observer] = await ethers.getSigners();
  const game = await ethers.deployContract("BlindCut");
  await game.waitForDeployment();
  await fhevm.assertCoprocessorInitialized(game, "BlindCut");
  return { alice, bob, observer, game };
}

async function openMatch(game: BlindCut, creator: HardhatEthersSigner, label?: string) {
  const receipt = await mined(await game.connect(creator).createMatch(), label);
  for (const log of receipt.logs) {
    const event = game.interface.parseLog(log);
    if (event?.name === "MatchCreated") return event.args.matchId as bigint;
  }
  throw new Error("Missing MatchCreated");
}

async function expectWrongPhase(game: BlindCut, id: bigint, phase: Phase) {
  const actions = [
    [[Phase.WaitingForOpponent], () => game.cancelMatch.staticCall(id)],
    [[Phase.WaitingForOpponent], () => game.joinAndDeal.staticCall(id)],
    [[Phase.SplitPending], () => game.submitSplit.staticCall(id, 7)],
    [[Phase.ChoosePending], () => game.chooseLot.staticCall(id, true)],
    [[Phase.Resolving], () => game.finalizeRound.staticCall(id, 0, "0x")],
    [[Phase.BetweenRounds], () => game.startRound2.staticCall(id)],
    [
      [Phase.WaitingForOpponent, Phase.SplitPending, Phase.ChoosePending, Phase.Resolving, Phase.BetweenRounds],
      () => game.claimTimeout.staticCall(id),
    ],
  ] as const;
  for (const [allowed, call] of actions) {
    if (!(allowed as readonly Phase[]).includes(phase)) {
      await expect(call()).to.be.revertedWithCustomError(game, "WrongPhase");
    }
  }
}

function peek(game: BlindCut, handle: string, signer: HardhatEthersSigner) {
  return fhevm.userDecryptEuint(FhevmType.euint8, handle, game, signer);
}

async function readCrates(
  game: BlindCut,
  crates: readonly string[],
  cutter: HardhatEthersSigner,
  chooser: HardhatEthersSigner,
) {
  const values: number[] = [];
  // Read sequentially so the mock coprocessor processes a deal once per block.
  for (const [index, handle] of crates.entries()) {
    values.push(Number(await peek(game, handle, index < 3 ? cutter : chooser)));
  }
  return values;
}

function reference(values: readonly number[], mask: number, pickX: boolean) {
  const inX = (index: number) => Boolean(mask & (1 << index));
  const median = (group: number[]) => group.sort((a, b) => a - b)[1];
  const chooser = median(values.filter((_, index) => inX(index) === pickX));
  const cutter = median(values.filter((_, index) => inX(index) !== pickX));
  return cutter === chooser ? 0 : cutter > chooser ? 1 : 2;
}

// Supply reproducible bytes to the mock RNG only. All other crypto calls use native entropy.
function mockCrateByte(seed: number, index: number) {
  return createHash("sha256").update(`Blind Cut crates ${seed}/${index}`).digest()[0];
}

// Seed for the full-match test: grades 14,4,15,2,1,14 then 5,9,1,10,2,11.
// Round 1 (Alice cuts 0b001011, Bob takes X) -> code 1; round 2 (Bob cuts 0b110100, Alice takes Y) -> code 2.
const FULL_MATCH_SEED = 1009;
const SEEDED_MATCH_RESULTS = [13, 14, 13];
const FULL_MATCH_CODES = [1, 2] as const;
const FULL_MATCH_SCORES = [
  [1, 0],
  [2, 0],
] as const;

describe("BlindCut (local FHEVM mock)", function () {
  before(function () {
    expect(network.name).to.equal("hardhat");
    expect(fhevm.isMock).to.equal(true);
  });

  it("plays two rounds, verifies stored-handle proofs, and scores the swapped roles", async function () {
    const { alice, bob, observer, game } = await deployGame();
    // Seeded deal: round 1 is a Cutter win (Alice), round 2 a Chooser win (Alice), so the
    // swapped-role scoring path is the same on every run.
    let draw = 0;
    ethers.randomBytes.register((length) => {
      if (length === 1) return Uint8Array.of(mockCrateByte(FULL_MATCH_SEED, draw++));
      return ethers.randomBytes._(length);
    });
    try {
      await playFullMatch(alice, bob, observer, game, () => draw);
    } finally {
      ethers.randomBytes.register(ethers.randomBytes._);
    }
  });

  async function playFullMatch(
    alice: HardhatEthersSigner,
    bob: HardhatEthersSigner,
    observer: HardhatEthersSigner,
    game: BlindCut,
    draws: () => number,
  ) {
    const deployment = game.deploymentTransaction();
    if (!deployment) throw new Error("Missing deployment transaction");
    await mined(deployment, "deploy");

    const id = await openMatch(game, alice, "createMatch");
    expect(id).to.equal(1n);
    await expectWrongPhase(game, id, Phase.WaitingForOpponent);
    expectFields(await game.getMatch(id), {
      playerA: alice.address,
      phase: BigInt(Phase.WaitingForOpponent),
    });
    await expect(game.startRound2(id)).to.be.revertedWithCustomError(game, "WrongPhase");
    await expect(game.connect(bob).joinAndDeal(id)).to.emit(game, "RoundDealt").withArgs(id, 0, alice, bob);
    await expectWrongPhase(game, id, Phase.SplitPending);
    const first = await game.getMatch(id);
    expectFields(first, {
      playerB: bob.address,
      cutter: alice.address,
      chooser: bob.address,
      roundIndex: 0n,
      phase: BigInt(Phase.SplitPending),
    });

    const score = new Map([
      [alice.address, 0],
      [bob.address, 0],
    ]);
    let prior: { code: number; proof: string } | undefined;
    let previousHandles: readonly string[] = [];
    for (const [round, cutter, chooser, mask, pickX] of [
      [0, alice, bob, 0b001011, true],
      [1, bob, alice, 0b110100, false],
    ] as const) {
      if (round === 1) {
        await expect(game.connect(observer).startRound2(id)).to.be.revertedWithCustomError(game, "WrongPlayer");
        const start = await game.connect(bob).startRound2(id);
        await expect(start).to.emit(game, "RoundDealt").withArgs(id, 1, bob, alice);
        await mined(start, "startRound2");
        await expect(game.connect(alice).startRound2(id)).to.be.revertedWithCustomError(game, "WrongPhase");
      }
      expectFields(await game.getMatch(id), {
        cutter: cutter.address,
        chooser: chooser.address,
        roundIndex: BigInt(round),
      });

      const { crates } = await game.getRoundHandles(id, round);
      expect(new Set([...previousHandles, ...crates]).size).to.equal(6 * (round + 1));
      expect(crates).not.to.include(ethers.ZeroHash);
      const grades = await readCrates(game, crates, cutter, chooser);
      expect(draws(), `draws after round ${round + 1}`).to.equal(6 * (round + 1));
      expect(grades).to.deep.equal(
        Array.from({ length: 6 }, (_, index) => mockCrateByte(FULL_MATCH_SEED, 6 * round + index) & 15),
      );
      if (round === 1) {
        await rejects(peek(game, previousHandles[0], cutter), userDenied);
        await rejects(peek(game, previousHandles[3], chooser), userDenied);
      }

      const split = await game.connect(cutter).submitSplit(id, mask);
      await expect(split).to.emit(game, "SplitSubmitted").withArgs(id, round, mask);
      await mined(split, `submitSplit R${round + 1}`);
      await expectWrongPhase(game, id, Phase.ChoosePending);
      const choose = await game.connect(chooser).chooseLot(id, pickX);
      await mined(choose, `chooseLot R${round + 1}`);
      const { outcomeHandle } = await game.getRoundHandles(id, round);
      await expect(choose).to.emit(game, "LotChosen").withArgs(id, round, pickX, outcomeHandle);
      expect(outcomeHandle).not.to.be.oneOf([ethers.ZeroHash, ...crates]);
      const resolving = await game.getMatch(id);
      expect(resolving.phase).to.equal(Phase.Resolving);
      expect(resolving.turnDeadline).to.equal(BigInt(await time.latest()) + (await game.RESOLVE_TIMEOUT()));
      await expectWrongPhase(game, id, Phase.Resolving);

      const code = reference(grades, mask, pickX);
      expect(code, `round ${round + 1} outcome`).to.equal(FULL_MATCH_CODES[round]);
      const { clearValues, abiEncodedClearValues, decryptionProof } = await fhevm.publicDecrypt([outcomeHandle]);
      expect(clearValues).to.deep.equal({ [outcomeHandle]: BigInt(code) });
      expect(abiEncodedClearValues).to.equal(ethers.AbiCoder.defaultAbiCoder().encode(["uint8"], [code]));
      await expect(game.finalizeRound(id, 3, decryptionProof)).to.be.revertedWithCustomError(game, "InvalidOutcome");
      await expect(game.finalizeRound(id, (code + 1) % 3, decryptionProof)).to.be.reverted;
      await expect(game.finalizeRound(id, code, "0x")).to.be.reverted;
      if (prior) await expect(game.finalizeRound(id, prior.code, prior.proof)).to.be.reverted;
      expect((await game.getMatch(id)).phase).to.equal(Phase.Resolving);

      if (code !== 0) {
        const winner = (code === 1 ? cutter : chooser).address;
        score.set(winner, score.get(winner)! + 1);
      }
      if (round === 0) await time.setNextBlockTimestamp(resolving.turnDeadline);
      const finalization = await game.connect(observer).finalizeRound(id, code, decryptionProof);
      await expect(finalization)
        .to.emit(game, "PublicDecryptionVerified")
        .withArgs([outcomeHandle], abiEncodedClearValues);
      await expect(finalization).to.emit(game, "RoundResolved").withArgs(id, round, code);
      await mined(finalization, `finalizeRound R${round + 1}`);
      const scoreA = score.get(alice.address)!;
      const scoreB = score.get(bob.address)!;
      expectFields(await game.getMatch(id), {
        scoreA: BigInt(scoreA),
        scoreB: BigInt(scoreB),
        phase: BigInt(round === 0 ? Phase.BetweenRounds : Phase.Completed),
      });
      expectFields(await game.getRoundHandles(id, round), {
        boxXMask: BigInt(mask),
        chooserPickedBoxX: pickX,
        finalized: true,
        timedOut: false,
        clearOutcome: BigInt(code),
      });
      expect([scoreA, scoreB], `scores after round ${round + 1}`).to.deep.equal(FULL_MATCH_SCORES[round]);
      if (round === 1) {
        const winner = scoreA === scoreB ? ethers.ZeroAddress : scoreA > scoreB ? alice.address : bob.address;
        await expect(finalization).to.emit(game, "MatchCompleted").withArgs(id, winner, scoreA, scoreB);
      }
      await expectWrongPhase(game, id, round === 0 ? Phase.BetweenRounds : Phase.Completed);
      prior = { code, proof: decryptionProof };
      previousHandles = crates;
    }
  }

  it("keeps crates owner-only and both medians private before and after settlement", async function () {
    const { alice, bob, observer, game } = await deployGame();
    const id = await openMatch(game, alice);
    await mined(await game.connect(bob).joinAndDeal(id), "joinAndDeal");
    const { crates } = await game.getRoundHandles(id, 0);
    for (const [index, handle] of crates.entries()) {
      const [owner, opponent] = index < 3 ? [alice, bob] : [bob, alice];
      expect(Number(await peek(game, handle, owner))).to.be.within(0, 15);
      await rejects(peek(game, handle, opponent), userDenied);
      await rejects(peek(game, handle, observer), userDenied);
      await rejects(fhevm.publicDecrypt([handle]), publicDenied);
    }

    await mined(await game.connect(alice).submitSplit(id, 0b000111));
    const receipt = await mined(await game.connect(bob).chooseLot(id, true));
    const { outcomeHandle } = await game.getRoundHandles(id, 0);

    // The last two executor comparisons take the medians in opposite orders.
    const comparisons = fhevm.parseCoprocessorEvents(receipt.logs).filter((event) => event.eventName === "FheGt");
    expect(comparisons).to.have.length(8);
    const first = comparisons[6].args as unknown as readonly [string, string, string, string, string];
    const second = comparisons[7].args as unknown as readonly [string, string, string, string, string];
    const medians = [first[1], first[2]];
    expect([second[2], second[1]]).to.deep.equal(medians);
    expect(new Set([...crates, outcomeHandle, ...medians]).size).to.equal(9);

    for (const median of medians) {
      for (const signer of [alice, bob, observer]) await rejects(peek(game, median, signer), userDenied);
      await rejects(fhevm.publicDecrypt([median]), publicDenied);
    }
    const { clearValues, decryptionProof } = await fhevm.publicDecrypt([outcomeHandle]);
    await mined(await game.finalizeRound(id, Number(clearValues[outcomeHandle as `0x${string}`]), decryptionProof));

    for (const handle of [...crates, ...medians]) {
      await rejects(fhevm.publicDecrypt([handle]), publicDenied);
    }
    for (const [index, handle] of crates.entries()) {
      await rejects(peek(game, handle, index < 3 ? bob : alice), userDenied);
      await rejects(peek(game, handle, observer), userDenied);
    }
    for (const median of medians) {
      for (const signer of [alice, bob, observer]) await rejects(peek(game, median, signer), userDenied);
    }
  });

  it("rejects invalid matches, phases, actors and every invalid uint8 split mask", async function () {
    const { alice, bob, observer, game } = await deployGame();
    await expect(game.getMatch(0)).to.be.revertedWithCustomError(game, "UnknownMatch");
    await expect(game.joinAndDeal(99)).to.be.revertedWithCustomError(game, "UnknownMatch");
    const cancelled = await openMatch(game, alice);
    await expect(game.connect(bob).cancelMatch(cancelled)).to.be.revertedWithCustomError(game, "WrongPlayer");
    const cancellation = await game.connect(alice).cancelMatch(cancelled);
    await expect(cancellation).to.emit(game, "MatchCancelled").withArgs(cancelled);
    await mined(cancellation, "cancelMatch");
    expectFields(await game.getMatch(cancelled), {
      phase: BigInt(Phase.Completed),
      playerB: ethers.ZeroAddress,
    });
    await expect(game.connect(bob).joinAndDeal(cancelled)).to.be.revertedWithCustomError(game, "WrongPhase");

    const id = await openMatch(game, alice);
    expect(id).to.equal(cancelled + 1n);
    await expect(game.getRoundHandles(id, 2)).to.be.revertedWithCustomError(game, "InvalidRound");
    expect((await game.getRoundHandles(id, 1)).crates).to.deep.equal(Array<string>(6).fill(ethers.ZeroHash));
    await expect(game.connect(alice).joinAndDeal(id)).to.be.revertedWithCustomError(game, "WrongPlayer");
    await mined(await game.connect(bob).joinAndDeal(id));
    await expect(game.connect(observer).joinAndDeal(id)).to.be.revertedWithCustomError(game, "WrongPhase");
    await expect(game.connect(alice).cancelMatch(id)).to.be.revertedWithCustomError(game, "WrongPhase");
    await expect(game.connect(bob).chooseLot(id, true)).to.be.revertedWithCustomError(game, "WrongPhase");
    await expect(game.connect(bob).submitSplit(id, 7)).to.be.revertedWithCustomError(game, "WrongPlayer");
    await expect(game.finalizeRound(id, 0, "0x")).to.be.revertedWithCustomError(game, "WrongPhase");
    for (let mask = 0; mask < 256; mask++) {
      if (!SPLITS.includes(mask)) {
        await expect(game.connect(alice).submitSplit.staticCall(id, mask)).to.be.revertedWithCustomError(
          game,
          "InvalidSplit",
        );
      }
    }
    await mined(await game.connect(alice).submitSplit(id, 7));
    await expect(game.connect(alice).submitSplit(id, 7)).to.be.revertedWithCustomError(game, "WrongPhase");
    await expect(game.connect(alice).chooseLot(id, true)).to.be.revertedWithCustomError(game, "WrongPlayer");
    await expect(game.connect(observer).chooseLot(id, true)).to.be.revertedWithCustomError(game, "WrongPlayer");
    await mined(await game.connect(bob).chooseLot(id, false));
    await expect(game.connect(bob).chooseLot(id, false)).to.be.revertedWithCustomError(game, "WrongPhase");
    await expect(game.connect(alice).claimTimeout(id)).to.be.revertedWithCustomError(game, "TimeoutNotReached");
  });

  it("enforces the exact deadline and forfeits either turn without making handles public", async function () {
    const { alice, bob, observer, game } = await deployGame();
    const id = await openMatch(game, alice);
    await mined(await game.connect(bob).joinAndDeal(id));
    const first = await game.getMatch(id);
    await expect(game.connect(bob).claimTimeout(id)).to.be.revertedWithCustomError(game, "TimeoutNotReached");
    await time.increaseTo(first.turnDeadline);
    await expect(game.connect(bob).claimTimeout.staticCall(id)).to.be.revertedWithCustomError(
      game,
      "TimeoutNotReached",
    );
    await game.connect(alice).submitSplit.staticCall(id, 7);
    await time.increase(1);
    await expect(game.connect(alice).submitSplit(id, 7)).to.be.revertedWithCustomError(game, "TurnExpired");
    for (const signer of [alice, observer]) {
      await expect(game.connect(signer).claimTimeout(id)).to.be.revertedWithCustomError(game, "WrongPlayer");
    }
    const splitTimeout = await game.connect(bob).claimTimeout(id);
    await expect(splitTimeout).to.emit(game, "RoundTimedOut").withArgs(id, 0, bob);
    await mined(splitTimeout, "claimTimeout split R1");
    const intermission = await game.getMatch(id);
    expectFields(intermission, {
      phase: BigInt(Phase.BetweenRounds),
      scoreB: 1n,
      turnDeadline: BigInt(await time.latest()) + (await game.TURN_TIMEOUT()),
    });
    await expect(game.connect(bob).claimTimeout(id)).to.be.revertedWithCustomError(game, "TimeoutNotReached");
    await time.setNextBlockTimestamp(intermission.turnDeadline);
    await mined(await game.connect(alice).startRound2(id));
    const second = await game.getMatch(id);
    await time.setNextBlockTimestamp(second.turnDeadline);
    await mined(await game.connect(bob).submitSplit(id, 7));
    const choosing = await game.getMatch(id);
    expect(choosing.turnDeadline).to.equal(second.turnDeadline + (await game.TURN_TIMEOUT()));
    await expect(game.connect(bob).claimTimeout(id)).to.be.revertedWithCustomError(game, "TimeoutNotReached");
    await time.increaseTo(choosing.turnDeadline);
    await expect(game.connect(bob).claimTimeout.staticCall(id)).to.be.revertedWithCustomError(
      game,
      "TimeoutNotReached",
    );
    await game.connect(alice).chooseLot.staticCall(id, true);
    await time.increase(1);
    await expect(game.connect(alice).chooseLot(id, true)).to.be.revertedWithCustomError(game, "TurnExpired");
    await expect(game.connect(alice).claimTimeout(id)).to.be.revertedWithCustomError(game, "WrongPlayer");
    const chooseTimeout = await game.connect(bob).claimTimeout(id);
    await expect(chooseTimeout).to.emit(game, "RoundTimedOut").withArgs(id, 1, bob);
    await expect(chooseTimeout).to.emit(game, "MatchCompleted").withArgs(id, bob, 0, 2);
    await mined(chooseTimeout, "claimTimeout choose R2");
    expectFields(await game.getMatch(id), {
      phase: BigInt(Phase.Completed),
      scoreA: 0n,
      scoreB: 2n,
      turnDeadline: 0n,
    });
    await expect(game.connect(bob).claimTimeout(id)).to.be.revertedWithCustomError(game, "WrongPhase");
    for (const [roundIndex, code] of [
      [0, 2],
      [1, 1],
    ] as const) {
      const round = await game.getRoundHandles(id, roundIndex);
      expectFields(round, {
        finalized: true,
        timedOut: true,
        clearOutcome: BigInt(code),
        outcomeHandle: ethers.ZeroHash,
      });
      for (const handle of round.crates) await rejects(fhevm.publicDecrypt([handle]), publicDenied);
    }
  });
  it("expires stale lobbies without a deal and accepts a join at the deadline", async function () {
    const { alice, bob, game } = await deployGame();
    expect(await game.nextMatchId()).to.equal(1n);
    const open = await openMatch(game, alice);
    const stale = await openMatch(game, alice);
    expect(await game.nextMatchId()).to.equal(stale + 1n);
    const expires = (await game.getMatch(stale)).turnDeadline;
    expect(expires).to.equal(BigInt(await time.latest()) + (await game.JOIN_TIMEOUT()));

    await time.setNextBlockTimestamp((await game.getMatch(open)).turnDeadline);
    await mined(await game.connect(bob).joinAndDeal(open));
    await time.increaseTo(expires);
    await expect(game.connect(alice).claimTimeout.staticCall(stale)).to.be.revertedWithCustomError(
      game,
      "TimeoutNotReached",
    );
    await time.increase(1);
    await expect(game.connect(bob).joinAndDeal(stale)).to.be.revertedWithCustomError(game, "TurnExpired");
    await expect(game.connect(bob).claimTimeout(stale)).to.be.revertedWithCustomError(game, "WrongPlayer");
    const closure = await game.connect(alice).claimTimeout(stale);
    await expect(closure).to.emit(game, "MatchExpired").withArgs(stale, Phase.WaitingForOpponent);
    await expect(closure).to.emit(game, "MatchCancelled").withArgs(stale);
    await mined(closure, "claimTimeout lobby");
    expectFields(await game.getMatch(stale), {
      phase: BigInt(Phase.Completed),
      playerB: ethers.ZeroAddress,
      scoreA: 0n,
      scoreB: 0n,
      turnDeadline: 0n,
    });
    expect((await game.getRoundHandles(stale, 0)).crates).to.deep.equal(Array(6).fill(ethers.ZeroHash));
  });

  it("closes an expired intermission with the points already earned", async function () {
    const { alice, bob, observer, game } = await deployGame();
    const id = await openMatch(game, alice);
    await mined(await game.connect(bob).joinAndDeal(id));
    await time.increaseTo((await game.getMatch(id)).turnDeadline + 1n);
    await mined(await game.connect(bob).claimTimeout(id));
    const intermission = await game.getMatch(id);
    await time.increaseTo(intermission.turnDeadline);
    await expect(game.connect(alice).claimTimeout.staticCall(id)).to.be.revertedWithCustomError(
      game,
      "TimeoutNotReached",
    );
    await time.increase(1);
    for (const player of [alice, bob]) {
      await expect(game.connect(player).startRound2(id)).to.be.revertedWithCustomError(game, "TurnExpired");
    }
    await expect(game.connect(observer).claimTimeout(id)).to.be.revertedWithCustomError(game, "WrongPlayer");
    // Alice can close the match even though Bob won the played round.
    const closure = await game.connect(alice).claimTimeout(id);
    await expect(closure).to.emit(game, "MatchExpired").withArgs(id, Phase.BetweenRounds);
    await expect(closure).to.emit(game, "MatchCompleted").withArgs(id, bob, 0, 1);
    await mined(closure, "claimTimeout intermission");
    expectFields(await game.getMatch(id), { phase: BigInt(Phase.Completed), roundIndex: 0n, turnDeadline: 0n });
    expect((await game.getRoundHandles(id, 1)).crates).to.deep.equal(Array(6).fill(ethers.ZeroHash));
  });

  it("rejects late proofs and closes expired resolving in either round without a point", async function () {
    const { alice, bob, observer, game } = await deployGame();
    for (const roundIndex of [0, 1]) {
      const id = await openMatch(game, alice);
      await mined(await game.connect(bob).joinAndDeal(id));
      if (roundIndex === 1) {
        await time.increaseTo((await game.getMatch(id)).turnDeadline + 1n);
        await mined(await game.connect(bob).claimTimeout(id));
        await mined(await game.connect(alice).startRound2(id));
      }
      const [cutter, chooser] = roundIndex === 0 ? [alice, bob] : [bob, alice];
      await mined(await game.connect(cutter).submitSplit(id, 7));
      await mined(await game.connect(chooser).chooseLot(id, true));
      const { outcomeHandle } = await game.getRoundHandles(id, roundIndex);
      const { clearValues, decryptionProof } = await fhevm.publicDecrypt([outcomeHandle]);
      const code = Number(clearValues[outcomeHandle as `0x${string}`]);
      await time.increaseTo((await game.getMatch(id)).turnDeadline);
      await game.connect(observer).finalizeRound.staticCall(id, code, decryptionProof);
      await expect(game.connect(chooser).claimTimeout.staticCall(id)).to.be.revertedWithCustomError(
        game,
        "TimeoutNotReached",
      );
      await time.increase(1);
      await expect(game.connect(observer).finalizeRound(id, code, decryptionProof)).to.be.revertedWithCustomError(
        game,
        "TurnExpired",
      );
      await expect(game.connect(observer).claimTimeout(id)).to.be.revertedWithCustomError(game, "WrongPlayer");
      const closure = await game.connect(chooser).claimTimeout(id);
      await expect(closure).to.emit(game, "MatchExpired").withArgs(id, Phase.Resolving);
      await expect(closure)
        .to.emit(game, "MatchCompleted")
        .withArgs(id, roundIndex === 0 ? ethers.ZeroAddress : bob.address, 0, roundIndex);
      await mined(closure, `claimTimeout resolving R${roundIndex + 1}`);
      expectFields(await game.getRoundHandles(id, roundIndex), { outcomeHandle, finalized: false, timedOut: false });
      await expect(game.startRound2(id)).to.be.revertedWithCustomError(game, "WrongPhase");
    }
  });

  it("awards a round-one choice forfeit and a round-two split forfeit, and supports a forfeit draw", async function () {
    const { alice, bob, game } = await deployGame();
    for (const draw of [false, true]) {
      const id = await openMatch(game, alice);
      await mined(await game.connect(bob).joinAndDeal(id));
      await mined(await game.connect(alice).submitSplit(id, 7));
      await time.increaseTo((await game.getMatch(id)).turnDeadline + 1n);
      const first = await game.connect(alice).claimTimeout(id);
      await expect(first).to.emit(game, "RoundTimedOut").withArgs(id, 0, alice);
      await mined(first, draw ? undefined : "claimTimeout choose R1");

      await mined(await game.connect(bob).startRound2(id));
      if (draw) await mined(await game.connect(bob).submitSplit(id, 7));
      await time.increaseTo((await game.getMatch(id)).turnDeadline + 1n);
      const second = await game.connect(draw ? bob : alice).claimTimeout(id);
      await expect(second)
        .to.emit(game, "RoundTimedOut")
        .withArgs(id, 1, draw ? bob : alice);
      await expect(second)
        .to.emit(game, "MatchCompleted")
        .withArgs(id, draw ? ethers.ZeroAddress : alice.address, draw ? 1 : 2, draw ? 1 : 0);
      await mined(second, draw ? undefined : "claimTimeout split R2");
    }
  });

  it("matches the plaintext oracle for all 20 masks, either pick, and either role order across 80 seeds", async function () {
    const { alice, bob, game } = await deployGame();
    // Flush any queued mock draws before installing the seeded byte source.
    const warmup = await openMatch(game, alice);
    await mined(await game.connect(bob).joinAndDeal(warmup));
    const { crates } = await game.getRoundHandles(warmup, 0);
    await peek(game, crates[0], alice);
    let seed = 0;
    let draw = 0;
    const outcomes = [0, 0, 0];
    const matchResults = [0, 0, 0];
    const proofByOutcome = new Map<number, { id: bigint; proof: string }>();
    const crossMatchRejections = new Set<number>();
    ethers.randomBytes.register((length) => {
      if (length === 1) return Uint8Array.of(mockCrateByte(seed, draw++));
      return ethers.randomBytes._(length);
    });

    try {
      for (const mask of SPLITS) {
        for (const pickX of [true, false]) {
          const id = await openMatch(game, alice);
          let scoreA = 0;
          let scoreB = 0;
          for (const [round, cutter, chooser] of [
            [0, alice, bob],
            [1, bob, alice],
          ] as const) {
            ++seed;
            draw = 0;
            await mined(
              round === 0 ? await game.connect(bob).joinAndDeal(id) : await game.connect(bob).startRound2(id),
            );
            const { crates } = await game.getRoundHandles(id, round);
            const values = await readCrates(game, crates, cutter, chooser);
            expect(draw, `seed ${seed}`).to.equal(6);
            expect(values).to.deep.equal(Array.from({ length: 6 }, (_, index) => mockCrateByte(seed, index) & 15));
            await mined(await game.connect(cutter).submitSplit(id, mask));
            await mined(await game.connect(chooser).chooseLot(id, pickX));
            const { outcomeHandle } = await game.getRoundHandles(id, round);
            const { clearValues, decryptionProof } = await fhevm.publicDecrypt([outcomeHandle]);
            const expected = reference(values, mask, pickX);
            expect(
              clearValues[outcomeHandle as `0x${string}`],
              `seed ${seed}, mask ${mask}, pickX ${pickX}, round ${round}`,
            ).to.equal(BigInt(expected));
            const previous = proofByOutcome.get(expected);
            if (previous && previous.id !== id && !crossMatchRejections.has(expected)) {
              await expect(game.finalizeRound(id, expected, previous.proof)).to.be.reverted;
              crossMatchRejections.add(expected);
            }
            proofByOutcome.set(expected, { id, proof: decryptionProof });
            await mined(await game.finalizeRound(id, expected, decryptionProof));
            ++outcomes[expected];
            // Round 1: Alice cuts; round 2: Bob cuts. Code 1 = Cutter point, 2 = Chooser point.
            if (expected !== 0) {
              const cutterIsAlice = round === 0;
              if ((expected === 1) === cutterIsAlice) ++scoreA;
              else ++scoreB;
            }
            expectFields(await game.getMatch(id), {
              scoreA: BigInt(scoreA),
              scoreB: BigInt(scoreB),
              phase: BigInt(round === 0 ? Phase.BetweenRounds : Phase.Completed),
            });
          }
          ++matchResults[scoreA > scoreB ? 0 : scoreB > scoreA ? 1 : 2];
        }
      }
    } finally {
      ethers.randomBytes.register(ethers.randomBytes._);
    }
    expect(seed).to.equal(80);
    expect(crossMatchRejections.size).to.equal(3);
    expect(outcomes).to.deep.equal([9, 39, 32]);
    // Match results over the 40 seeded matches: [Alice wins, Bob wins, draws].
    expect(matchResults).to.deep.equal(SEEDED_MATCH_RESULTS);
    console.log(`    ${seed} seeds: ${outcomes[0]} ties, ${outcomes[1]} Cutter wins, ${outcomes[2]} Chooser wins`);
  });
});
