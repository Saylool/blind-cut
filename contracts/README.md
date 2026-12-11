# BLIND CUT contract

BLIND CUT is a two-player cut-and-choose game with split visibility. Each round grants the Cutter a private look at
crates 0–2 and the Chooser a private look at crates 3–5. The Cutter puts three crates in Box X, leaving the other three
in Box Y. The Chooser takes one box and the Cutter receives the other. The higher median wins one virtual point. The
roles swap for a fresh second deal, and the higher total wins the match. Equal medians earn zero points. Equal totals
draw the match. The game has zero financial stakes.

## Why FHEVM, why commit-reveal and VRF fail

BLIND CUT gives the players disjoint views of six grades and one turn in each cut-and-choose role. The rules use crate
allocation and the median of each box to determine a result. They require neither a card hand, a bluff call, hidden
fleet positions, bidding, nor a guess. FHEVM computes both medians from the split views and opens only the comparison
code. No crate grade or median is revealed on-chain, even after the match.

Commitments can bind a grade, but ordinary commit-reveal requires a dealer or another private distribution protocol to
give each player only their three grades. Verifying the two medians by revealing the commitments would publish all six
grades and let a player block scoring by withholding a reveal. A public VRF seed would let both players compute all six
grades before making a move. FHEVM combines encrypted randomness, per-player access and verifiable result-only
settlement.

## Contract interface

The [ABI](abi/BlindCut.json) is a JSON array from the compiled artifact. Match IDs begin at 1 and round indices begin
at 0. `nextMatchId() - 1` gives the number of allocated matches. Read current roles, scores and the inclusive phase
deadline from `getMatch`. Read either round using `getRoundHandles`, including the six opaque crate handles, Box X mask,
choice, outcome handle and settlement fields. An undealt round returns zero handles. `finalized` indicates a scored
round, while `timedOut` indicates a player forfeit.

| Phase              | Value | Window | Action                                                                              |
| ------------------ | ----: | -----: | ----------------------------------------------------------------------------------- |
| WaitingForOpponent |     0 | 15 min | The creator may cancel. A different address may join and deal through the deadline. |
| SplitPending       |     1 |  5 min | The Cutter assigns exactly three crates to Box X using the six-bit mask.            |
| ChoosePending      |     2 |  5 min | The Chooser selects Box X with `true` or Box Y with `false`.                        |
| Resolving          |     3 | 15 min | Any address may submit the public decryption proof to `finalizeRound`.              |
| BetweenRounds      |     4 |  5 min | Either player may start round two, swap roles and deal fresh crates.                |
| Completed          |     5 |      — | Final state. A zero deadline denotes completion.                                    |

A lobby is open to any other address until it expires. A completed match with `playerB == address(0)` is a cancelled or
expired lobby. `MatchCancelled` records the closure, and `MatchExpired` also identifies a closure for expiry. For a
joined match, `MatchCompleted` reports the final scores and uses the zero address for a draw.

Actions are allowed through the deadline, inclusive. After it passes, `claimTimeout` gives the waiting player a point
for a missed split or choice. The lobby creator can close an expired lobby. Either participant can close an expired
proof window or intermission. These closures preserve the points already earned, emit `MatchExpired`, and award no extra
point. An expired proof window leaves its round unfinalized. Its outcome handle remains publicly decryptable because the
permission was granted when the box was chosen. A late proof or a late start cannot restart play.

## Confidentiality and verification

| Data                                      | Access                                                                                                                                                                                              |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Crates 0–2 and 3–5                        | The contract may compute on every crate. Only the player assigned to that half may directly user-decrypt it. These grants persist for the original owners after settlement and after the role swap. |
| Both medians and intermediate comparisons | Transient computation access. No player decryption grants and no public decryption permission.                                                                                                      |
| Encrypted round outcome                   | Publicly decryptable after the choice. The code is `0` for tie, `1` for Cutter, and `2` for Chooser.                                                                                                |
| Match and round metadata                  | Player addresses, ciphertext handles, partition, choice, deadlines, scores and settlement are public.                                                                                               |

The contract deals six encrypted grades in `[0, 15]` via `FHE.randEuint8(16)`. It uses parallel `FHE.gt` comparisons,
`FHE.xor` and `FHE.select` to compute each median and compare the results. Every crate grade and median remains
ciphertext-only on-chain throughout play and after settlement. Player-side decryption intentionally discloses the three
assigned grades to that player. A player can share or delegate their own access. Public moves and the winner code can
reveal inequalities and may support inference when combined with private grades or other information.
[Zama encrypted randomness](https://docs.zama.org/protocol/solidity-guides/smart-contract/operations/random),
[Zama access control](https://docs.zama.org/protocol/solidity-guides/smart-contract/acl).

After `LotChosen`, fetch `publicDecrypt([outcomeHandle])` through the relayer SDK. Call
`finalizeRound(matchId, code, decryptionProof)` with the returned code and proof. The contract verifies the signatures
against its own stored handle and `abi.encode(code)` before scoring. The verification emits `PublicDecryptionVerified`.
Any caller can settle a valid result, including an observer.
[Zama public decryption](https://docs.zama.org/protocol/solidity-guides/smart-contract/oracle).

The deal assumes Zama's encrypted RNG is unpredictable and that the configured FHEVM coprocessors and Gateway follow the
protocol and apply host-chain ACLs correctly. The role swap gives each player one turn in each role. Confidentiality and
certificate integrity rely on the configured threshold KMS and verifier. The relayer and Gateway must be available to
obtain decryptions. If an outage outlasts the proof window, either player can close the match with the scores already
earned. Use of two distinct addresses leaves player identity and collusion outside the game rules.
[Zama coprocessor](https://docs.zama.org/protocol/protocol/overview/coprocessor),
[Zama KMS](https://docs.zama.org/protocol/protocol/overview/kms).

## Build and verify

Use Node 20 or later. The copied spike lockfile pins Solidity library `0.11.1`, Hardhat FHEVM plugin `0.4.2`, relayer
SDK `0.4.1` and solc-js `0.8.27` with Cancun. The compiler runs from the installed npm package.

```sh
npm ci --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org
npm test
npm run typecheck
npm run lint
npm run deploy:local
```

The local deployment uses an ephemeral Hardhat FHEVM mock and verifies a six-handle deal. The mock suite checks all 20
masks, both choices and both role orders over 80 seeded rounds, checks the per-player ACL and private medians, and
verifies timeouts and tampered or replayed proofs. The mock simulates FHE and proof signing and its measurements describe local behavior.

## Mock gas and Sepolia HCU headroom

Gas figures are local samples. Headroom compares mock HCU usage with the documented Sepolia per-transaction caps of
20,000,000 global HCU and 5,000,000 depth. Live Sepolia gas, proof latency and execution remain unverified.

| Call                          |         Mock gas | Global HCU | Max HCU depth | Global / depth headroom |
| ----------------------------- | ---------------: | ---------: | ------------: | ----------------------: |
| `joinAndDeal` / `startRound2` |  557,095–594,035 |    138,000 |        23,000 |  19,862,000 / 4,977,000 |
| `submitSplit`                 |           56,817 |          0 |             0 |  20,000,000 / 5,000,000 |
| `chooseLot`                   |  388,579–391,375 |    890,096 |       360,000 |  19,109,904 / 4,640,000 |
| `finalizeRound`               | ~103,000–109,000 |          0 |             0 |  20,000,000 / 5,000,000 |

`chooseLot` uses 4.5% of the global budget and 7.2% of the depth budget. Its parallel median circuit lowers global HCU
by 12.9% and depth by 29.5% compared with the original clamp circuit. The same 80 seeded rounds matched the plaintext
reference after the change.

## Sepolia deployment

Run `./deploy-sepolia.sh` (see [DEPLOY.md](DEPLOY.md)). It checks the RPC chain ID before asking for anything, then
reads the deployer key through a hidden prompt and hands it only to the Hardhat child process: the key never appears in
a file, a log, a command argument or shell history. Use a throwaway wallet funded only with faucet Sepolia ETH, since
processes of the same user can read a child's environment while it runs. `--kuru` checks chain and balance without
deploying. The script prints the broadcast transaction hash before waiting for confirmation, then the contract address
and the source-verification command (`npx --no-install hardhat verify --network sepolia <address>`, Sourcify, no API
key needed), which it does not run. `ZamaEthereumConfig` selects the installed library's Sepolia ACL, executor and
KMS verifier addresses.
[Zama network addresses](https://docs.zama.org/protocol/solidity-guides/smart-contract/configure/contract_addresses).
