## 2026-12-11T11:03:26Z — Round two

- Added `JOIN_TIMEOUT() → uint256`. Open lobbies accept joins for 900 seconds.
- Added `RESOLVE_TIMEOUT() → uint256`. Public outcome proofs may finalize a round for 900 seconds after a choice.
- Added `nextMatchId() → uint256`. This returns the next allocatable ID.
- Added `MatchExpired(uint256 indexed matchId, uint8 indexed expiredPhase)`. The phase uses the existing enum values.
  Expiry closes the match without awarding a point.

Existing ABI entries and phase numbers are preserved. The existing `getMatch` deadline now also covers lobby, resolving
and intermission. `claimTimeout` closes those expired phases. `joinAndDeal`, `finalizeRound` and `startRound2` reject
late calls with the existing `TurnExpired` error.
