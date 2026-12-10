# 20: Game-day recap and Streamer attribution stats

**Source:** [the spec](../../memecoin-game-day/spec.md).

**Blocked by:** 15, 16

**Status:** resolved

**Assignee:** MrSufferer

**What to build:** after the game day ends at 06:00 UTC a Trader can share a recap card of their settled positions with the net result as a percentage. The Streamer console shows "Traders you brought" and their volume from the first-touch attribution.

- [ ] The recap follows the share-card rules (no address, percentages by default, Demo never as $)
- [ ] Attribution stats count each Trader once, first touch only

## Resolution

Merged to Flashstep `integration/solana-game-day` at `54ef0ab`. Signed-in Traders can share an anonymous recap of the last completed 06:00 UTC game day, with separate Games and Demo return percentages. Streamer stats count each wallet once under its first-touch Streamer. Confirmed volume and recaps require the operator's validated `ACCOUNT_HISTORY_FILE` with complete coverage, documented in `packages/account-service/HISTORY.md`. Missing coverage displays as unavailable. No production history feed has been connected. All 304 Game-day and 41 Account Service tests, both type checks, and local HTML, Open Graph and region smoke tests passed.
