// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, ebool, euint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title Blind Cut
/// @notice Two rounds of private crate inspection and public cut-and-choose.
contract BlindCut is ZamaEthereumConfig {
    /// @notice Time to split, choose, or start the next round.
    uint256 public constant TURN_TIMEOUT = 5 minutes;
    /// @notice Time for another player to join an open lobby.
    uint256 public constant JOIN_TIMEOUT = 15 minutes;
    /// @notice Time to submit a decryption proof after a box is chosen.
    uint256 public constant RESOLVE_TIMEOUT = 15 minutes;
    /// @notice Exclusive upper bound for encrypted crate grades.
    uint8 public constant CRATE_BOUND = 16;

    /// @notice Lifecycle phases in their public ABI order.
    enum MatchPhase {
        WaitingForOpponent,
        SplitPending,
        ChoosePending,
        Resolving,
        BetweenRounds,
        Completed
    }

    /// @notice Public roles, scores and phase for a match.
    /// @dev turnDeadline is the inclusive Unix deadline for the current phase, or zero for Completed.
    struct Match {
        address playerA;
        address playerB;
        address cutter;
        address chooser;
        MatchPhase phase;
        uint8 roundIndex;
        uint8 scoreA;
        uint8 scoreB;
        uint64 turnDeadline;
    }

    /// @notice Encrypted crate handles, box selection and settlement state.
    /// @dev Crates 0–2 are granted to the Cutter and 3–5 to the Chooser for this round.
    /// Box X uses bit i for crate i. Exactly three of bits 0–5 are set.
    /// A finalized outcome is 0 for tie, 1 for Cutter, or 2 for Chooser.
    struct RoundData {
        euint8[6] crates;
        euint8 outcomeHandle;
        uint8 boxXMask;
        bool chooserPickedBoxX;
        bool finalized;
        bool timedOut;
        uint8 clearOutcome;
    }

    /// @notice The match ID has never been allocated.
    error UnknownMatch();
    /// @notice The round index must be 0 or 1.
    error InvalidRound();
    /// @notice The current match phase does not accept this action.
    error WrongPhase();
    /// @notice The caller does not hold the required player role.
    error WrongPlayer();
    /// @notice Box X must select exactly three of the six crates.
    error InvalidSplit();
    /// @notice The supplied outcome code is outside 0–2.
    error InvalidOutcome();
    /// @notice The action was submitted after the current deadline.
    error TurnExpired();
    /// @notice The deadline has not yet passed.
    error TimeoutNotReached();

    /// @notice An open lobby was created.
    /// @param matchId New match ID.
    /// @param playerA Creator and first Cutter.
    event MatchCreated(uint256 indexed matchId, address indexed playerA);
    /// @notice An unjoined lobby closed.
    /// @param matchId Closed lobby ID.
    event MatchCancelled(uint256 indexed matchId);
    /// @notice A lobby, proof window or intermission expired without awarding a point.
    /// @param matchId Expired match ID.
    /// @param expiredPhase Phase whose deadline elapsed.
    event MatchExpired(uint256 indexed matchId, MatchPhase indexed expiredPhase);
    /// @notice Six fresh crates were dealt to the two roles.
    /// @param matchId Match ID.
    /// @param roundIndex Zero-based round index.
    /// @param cutter Player with private access to crates 0–2.
    /// @param chooser Player with private access to crates 3–5.
    event RoundDealt(uint256 indexed matchId, uint8 indexed roundIndex, address cutter, address chooser);
    /// @notice The Cutter locked their partition.
    /// @param matchId Match ID.
    /// @param roundIndex Zero-based round index.
    /// @param boxXMask Bit i is set for each crate i in Box X.
    event SplitSubmitted(uint256 indexed matchId, uint8 indexed roundIndex, uint8 boxXMask);
    /// @notice The Chooser selected a box and the outcome became publicly decryptable.
    /// @param matchId Match ID.
    /// @param roundIndex Zero-based round index.
    /// @param pickBoxX True for Box X, false for Box Y.
    /// @param outcomeHandle Handle of the encrypted outcome code.
    event LotChosen(uint256 indexed matchId, uint8 indexed roundIndex, bool pickBoxX, bytes32 outcomeHandle);
    /// @notice The contract verified a round outcome proof.
    /// @param matchId Match ID.
    /// @param roundIndex Zero-based round index.
    /// @param clearOutcome 0 for tie, 1 for Cutter, 2 for Chooser.
    event RoundResolved(uint256 indexed matchId, uint8 indexed roundIndex, uint8 clearOutcome);
    /// @notice A player earned a forfeit point after waiting for a split or choice.
    /// @param matchId Match ID.
    /// @param roundIndex Zero-based round index.
    /// @param winner Waiting player who earned the point.
    event RoundTimedOut(uint256 indexed matchId, uint8 indexed roundIndex, address winner);
    /// @notice A joined match closed and its earned score is final.
    /// @param matchId Match ID.
    /// @param winner Player with the higher score, or the zero address on equal scores.
    /// @param scoreA Points earned by player A.
    /// @param scoreB Points earned by player B.
    event MatchCompleted(uint256 indexed matchId, address winner, uint8 scoreA, uint8 scoreB);

    uint256 private _nextMatchId = 1;
    mapping(uint256 matchId => Match) private _matches;
    mapping(uint256 matchId => RoundData[2]) private _rounds;

    /// @notice Open a lobby and start its join window.
    /// @return matchId Newly allocated ID, starting at 1.
    function createMatch() external returns (uint256 matchId) {
        matchId = _nextMatchId++;
        Match storage game = _matches[matchId];
        game.playerA = msg.sender;
        game.turnDeadline = uint64(block.timestamp + JOIN_TIMEOUT);
        emit MatchCreated(matchId, msg.sender);
    }

    /// @notice Close an unjoined lobby as its creator.
    /// @param matchId Match ID.
    function cancelMatch(uint256 matchId) external {
        Match storage game = _getMatch(matchId);
        if (game.phase != MatchPhase.WaitingForOpponent) revert WrongPhase();
        if (msg.sender != game.playerA) revert WrongPlayer();
        _cancelLobby(matchId, game);
    }

    function _cancelLobby(uint256 matchId, Match storage game) private {
        game.phase = MatchPhase.Completed;
        game.turnDeadline = 0;
        emit MatchCancelled(matchId);
    }

    /// @notice Join before the lobby expires and deal the first round.
    /// @param matchId Match ID.
    function joinAndDeal(uint256 matchId) external {
        Match storage game = _getMatch(matchId);
        if (game.phase != MatchPhase.WaitingForOpponent) revert WrongPhase();
        if (msg.sender == game.playerA) revert WrongPlayer();
        if (block.timestamp > game.turnDeadline) revert TurnExpired();
        game.playerB = msg.sender;
        game.cutter = game.playerA;
        game.chooser = msg.sender;
        _dealRound(matchId, game);
    }

    /// @notice Lock the Cutter's partition.
    /// @param matchId Match ID.
    /// @param boxXMask Six-bit mask with exactly three set bits. Bit i assigns crate i to Box X.
    function submitSplit(uint256 matchId, uint8 boxXMask) external {
        Match storage game = _getMatch(matchId);
        if (game.phase != MatchPhase.SplitPending) revert WrongPhase();
        if (msg.sender != game.cutter) revert WrongPlayer();
        if (block.timestamp > game.turnDeadline) revert TurnExpired();
        if (boxXMask > 0x3f) revert InvalidSplit();
        uint8 count;
        for (uint8 bits = boxXMask; bits != 0; bits &= bits - 1) {
            ++count;
        }
        if (count != 3) revert InvalidSplit();

        _rounds[matchId][game.roundIndex].boxXMask = boxXMask;
        game.phase = MatchPhase.ChoosePending;
        game.turnDeadline = uint64(block.timestamp + TURN_TIMEOUT);
        emit SplitSubmitted(matchId, game.roundIndex, boxXMask);
    }

    /// @notice Choose a box as the Chooser and publish the decryptable outcome handle.
    /// @param matchId Match ID.
    /// @param pickBoxX True for Box X, false for Box Y.
    function chooseLot(uint256 matchId, bool pickBoxX) external {
        Match storage game = _getMatch(matchId);
        if (game.phase != MatchPhase.ChoosePending) revert WrongPhase();
        if (msg.sender != game.chooser) revert WrongPlayer();
        if (block.timestamp > game.turnDeadline) revert TurnExpired();

        RoundData storage round = _rounds[matchId][game.roundIndex];
        euint8 outcome = _evaluate(round, pickBoxX);
        FHE.allowThis(outcome);
        FHE.makePubliclyDecryptable(outcome);

        round.chooserPickedBoxX = pickBoxX;
        round.outcomeHandle = outcome;
        game.phase = MatchPhase.Resolving;
        game.turnDeadline = uint64(block.timestamp + RESOLVE_TIMEOUT);
        emit LotChosen(matchId, game.roundIndex, pickBoxX, euint8.unwrap(outcome));
    }

    /// @notice Verify and score a round before its proof window expires. Any address may submit.
    /// @param matchId Match ID.
    /// @param clearOutcome 0 for tie, 1 for Cutter, 2 for Chooser.
    /// @param decryptionProof KMS proof for the stored outcome handle and ABI-encoded code.
    function finalizeRound(uint256 matchId, uint8 clearOutcome, bytes calldata decryptionProof) external {
        Match storage game = _getMatch(matchId);
        if (game.phase != MatchPhase.Resolving) revert WrongPhase();
        if (block.timestamp > game.turnDeadline) revert TurnExpired();
        if (clearOutcome > 2) revert InvalidOutcome();

        RoundData storage round = _rounds[matchId][game.roundIndex];
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = euint8.unwrap(round.outcomeHandle);
        FHE.checkSignatures(handles, abi.encode(clearOutcome), decryptionProof);

        emit RoundResolved(matchId, game.roundIndex, clearOutcome);
        _finishRound(matchId, game, round, clearOutcome);
    }

    /// @notice Start the second round before intermission expires. Either participant may start.
    /// @param matchId Match ID.
    function startRound2(uint256 matchId) external {
        Match storage game = _getMatch(matchId);
        if (game.phase != MatchPhase.BetweenRounds) revert WrongPhase();
        if (msg.sender != game.playerA && msg.sender != game.playerB) revert WrongPlayer();
        if (block.timestamp > game.turnDeadline) revert TurnExpired();
        game.roundIndex = 1;
        game.cutter = game.playerB;
        game.chooser = game.playerA;
        _dealRound(matchId, game);
    }

    /// @notice Close an expired phase. Only an expired split or choice can award a forfeit point.
    /// @param matchId Match ID.
    function claimTimeout(uint256 matchId) external {
        Match storage game = _getMatch(matchId);
        MatchPhase phase = game.phase;
        if (phase == MatchPhase.Completed) revert WrongPhase();

        if (
            phase == MatchPhase.WaitingForOpponent || phase == MatchPhase.Resolving || phase == MatchPhase.BetweenRounds
        ) {
            if (msg.sender != game.playerA && msg.sender != game.playerB) revert WrongPlayer();
            if (block.timestamp <= game.turnDeadline) revert TimeoutNotReached();
            emit MatchExpired(matchId, phase);
            if (phase == MatchPhase.WaitingForOpponent) {
                _cancelLobby(matchId, game);
            } else {
                _completeMatch(matchId, game);
            }
            return;
        }

        bool waitingForSplit = phase == MatchPhase.SplitPending;
        address winner = waitingForSplit ? game.chooser : game.cutter;
        if (msg.sender != winner) revert WrongPlayer();
        if (block.timestamp <= game.turnDeadline) revert TimeoutNotReached();

        RoundData storage round = _rounds[matchId][game.roundIndex];
        round.timedOut = true;
        emit RoundTimedOut(matchId, game.roundIndex, winner);
        _finishRound(matchId, game, round, waitingForSplit ? 2 : 1);
    }

    /// @notice Read current public state. A completed lobby with zero player B was cancelled or expired.
    /// @param matchId Match ID.
    /// @return matchData Roles, phase, scores, and current deadline.
    function getMatch(uint256 matchId) external view returns (Match memory matchData) {
        return _getMatch(matchId);
    }

    /// @notice Read the ID that the next lobby will receive. The allocated count is this ID minus one.
    /// @return The next match ID.
    function nextMatchId() external view returns (uint256) {
        return _nextMatchId;
    }

    /// @notice Read public metadata for either round.
    /// @param matchId Match ID.
    /// @param roundIndex Zero-based round index, 0 or 1.
    /// @return crates Six crate handles, or zero handles before a deal.
    /// @return outcomeHandle Handle made publicly decryptable after the choice, or zero before a choice.
    /// @return boxXMask Bit i is set for crate i in Box X, or zero before a split.
    /// @return chooserPickedBoxX Whether the Chooser picked Box X.
    /// @return finalized Whether the round was scored as verified or forfeited.
    /// @return timedOut Whether an expired player turn awarded the point.
    /// @return clearOutcome Finalized code, 0 for tie, 1 for Cutter, 2 for Chooser.
    function getRoundHandles(
        uint256 matchId,
        uint8 roundIndex
    )
        external
        view
        returns (
            bytes32[6] memory crates,
            bytes32 outcomeHandle,
            uint8 boxXMask,
            bool chooserPickedBoxX,
            bool finalized,
            bool timedOut,
            uint8 clearOutcome
        )
    {
        _getMatch(matchId);
        if (roundIndex > 1) revert InvalidRound();

        RoundData storage round = _rounds[matchId][roundIndex];
        for (uint256 i; i < 6; ++i) {
            crates[i] = euint8.unwrap(round.crates[i]);
        }
        return (
            crates,
            euint8.unwrap(round.outcomeHandle),
            round.boxXMask,
            round.chooserPickedBoxX,
            round.finalized,
            round.timedOut,
            round.clearOutcome
        );
    }

    function _getMatch(uint256 matchId) private view returns (Match storage game) {
        game = _matches[matchId];
        if (game.playerA == address(0)) revert UnknownMatch();
    }

    function _dealRound(uint256 matchId, Match storage game) private {
        RoundData storage round = _rounds[matchId][game.roundIndex];
        for (uint256 i; i < 6; ++i) {
            euint8 crate = FHE.randEuint8(CRATE_BOUND);
            FHE.allowThis(crate);
            FHE.allow(crate, i < 3 ? game.cutter : game.chooser);
            round.crates[i] = crate;
        }
        game.phase = MatchPhase.SplitPending;
        game.turnDeadline = uint64(block.timestamp + TURN_TIMEOUT);
        emit RoundDealt(matchId, game.roundIndex, game.cutter, game.chooser);
    }

    function _finishRound(uint256 matchId, Match storage game, RoundData storage round, uint8 clearOutcome) private {
        round.finalized = true;
        round.clearOutcome = clearOutcome;
        if (clearOutcome != 0) {
            address winner = clearOutcome == 1 ? game.cutter : game.chooser;
            if (winner == game.playerA) {
                ++game.scoreA;
            } else {
                ++game.scoreB;
            }
        }

        if (game.roundIndex == 0) {
            game.phase = MatchPhase.BetweenRounds;
            game.turnDeadline = uint64(block.timestamp + TURN_TIMEOUT);
        } else {
            _completeMatch(matchId, game);
        }
    }

    function _completeMatch(uint256 matchId, Match storage game) private {
        game.phase = MatchPhase.Completed;
        game.turnDeadline = 0;
        address winner = address(0);
        if (game.scoreA > game.scoreB) winner = game.playerA;
        if (game.scoreB > game.scoreA) winner = game.playerB;
        emit MatchCompleted(matchId, winner, game.scoreA, game.scoreB);
    }

    function _evaluate(RoundData storage round, bool pickBoxX) private returns (euint8) {
        uint8 chooserMask = pickBoxX ? round.boxXMask : round.boxXMask ^ 0x3f;
        euint8[3] memory cutterBox;
        euint8[3] memory chooserBox;
        uint256 cutterIndex;
        uint256 chooserIndex;
        for (uint256 i; i < 6; ++i) {
            if ((chooserMask & (1 << i)) != 0) {
                chooserBox[chooserIndex++] = round.crates[i];
            } else {
                cutterBox[cutterIndex++] = round.crates[i];
            }
        }

        euint8 cutterMedian = _median3(cutterBox);
        euint8 chooserMedian = _median3(chooserBox);
        ebool cutterWins = FHE.gt(cutterMedian, chooserMedian);
        ebool chooserWins = FHE.gt(chooserMedian, cutterMedian);
        euint8 cutterOrTie = FHE.select(cutterWins, FHE.asEuint8(1), FHE.asEuint8(0));
        return FHE.select(chooserWins, FHE.asEuint8(2), cutterOrTie);
    }

    /// @dev Compare all three pairs in parallel. XOR detects a value between the other two, including ties.
    function _median3(euint8[3] memory box) private returns (euint8) {
        (euint8 a, euint8 b, euint8 c) = (box[0], box[1], box[2]);
        ebool ab = FHE.gt(a, b);
        ebool bc = FHE.gt(b, c);
        ebool ac = FHE.gt(a, c);
        ebool pickA = FHE.xor(ab, ac);
        ebool pickC = FHE.xor(bc, ac);
        return FHE.select(pickA, a, FHE.select(pickC, c, b));
    }
}
