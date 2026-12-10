# 14: Verified Streams and the Streamer console

**Source:** [the spec](../../memecoin-game-day/spec.md).

**Blocked by:** 07, 10

**Status:** resolved

**Assignee:** MrSufferer

**What to build:** Streamers opening markets in phase 1. A Stream is (platform URL, coin mint, Streamer wallet), verified by a one-time code in the title or description, or on Pump.fun when the livestream API's `creatorAddress` matches the Streamer's wallet (the code stays the fallback). A curated Streamer signs into the console with their wallet and asks for Up or down or a mirrored pair; the console sends the signed request to the Crank, which checks the allowlist, the verification and the per-Stream limit. The Streams tab shows the live-coin row, a player (YouTube, Twitch with `parent`, Kick embedded; Pump.fun a thumbnail and "Watch on Pump.fun"), "Streamer holds X% of supply · creator holds Y%" with a badge at ≥5% marked "known wallets only", and the Streamer's own position in each market.

- [ ] No market opens on an unverified Stream
- [ ] At most one Up or down and one pair per Stream at a time
- [ ] A Streamer can pick the moment, never a single side
- [ ] Markets keep running to their end time after a Stream ends
- [ ] Holdings are read live from the linked and creator wallets

## Resolution

Merged to Flashstep `integration/solana-game-day` at d2b61bc.

**What's built:**
- The Streamer desk in `packages/crank-service` covers:
  - The allowlist and signed requests.
  - Verification: Pump.fun `creatorAddress` first, then a one-time code in the title or description.
  - The per-Stream slot, reserved before the Crank is called.
  - The menu: updown-5, updown-15, pair-20 and pair-50. None of them carries a side, threshold or price.
  - `planJob`/`advancePair` and a jobs file the hosts poll.
- The console at `/streamer`.
- The Streams tab shows the player (YouTube, Twitch with `parent`, Kick, and Pump.fun as a thumbnail), the holdings badge and the Streamer's position.
- `readHoldings` reads supply and wallet token accounts over RPC.

**Criteria:** all five are covered by tests.
- No market opens on an unverified Stream.
- Each Stream has at most one Up or down and one pair.
- A Streamer picks the moment, never a side.
- Markets keep running after a Stream ends.
- Holdings are read live, though only as a library so far.

**Tests:** `yarn crank:test` (99), `game-day:test` (188), `account:test` (28) and `slate:test` (25), plus type checks.

**Partial:**
- The Snapshot doesn't carry real holdings, player or position data yet, because Streams still run on fixtures.
- Pairs have no feed for the quote reserve, the price history or the coin facts, so `host-main` refuses every pair as "not offered".
- A pair the keeper refuses later holds its slot until its end time.
- The Pump.fun livestream endpoint is unverified; any failure falls back to the code.
- Desk state is in memory and is lost on restart.

**User steps:**
1. Run `streamer:start` with `STREAMER_ALLOWLIST`, `STREAMER_JOBS` and `STREAMER_ALLOWED_ORIGIN`.
2. Share `STREAMER_JOBS` and `PAIR_DIR` between the Crank hosts.
3. Set `NEXT_PUBLIC_STREAMER_URL` on the app.
4. Check the Pump.fun livestream response on a live stream.
