# 29: Synthetic Streamer, labelled on the screen

**Source:** [Ticket 28](28-synthetic-streamer-service.md), whose "Contract with the browser" section fixes the data shape.

**Blocked by:** None (can start immediately against that contract)

**Status:** resolved

**Assignee:** MrSufferer

**Skills:** `mattpocock-skills:tdd`.

**What to build:** in `packages/game-day`, show a synthetic Streamer's markets on the Streams tab, in the market detail, through `/s/<marketId>` and on the overlay, so a Trader can buy, sell, Check and claim as on any Stream market. Every one of those places must say plainly that it is a rehearsal with no broadcast.

- `projectLiveStreams` shows entries that are verified or have `synthetic: true`. A synthetic entry is never shown as verified. An ordinary unverified Stream stays hidden.
- Model it explicitly rather than with invented values: no platform, no Streamer address, no viewer count, no "LIVE" badge, no player and no holdings note.
- Copy: "Rehearsal market" and "Opened by the operator for testing. No Streamer or broadcast is behind it." Keep it consistent across surfaces.
- Only Devnet Predict markets (`PREDICT_PROGRAM`) attach to a synthetic entry, and only through its listing, never through the mint or ticker fallback match. A synthetic entry must not change which verified Stream a market with the same mint matches.
- The Streamer console does not list synthetic entries as anyone's Stream.
- Trading, Check and claim code is not forked for this.

## Acceptance

- [x] Streams tab, detail, shared link and overlay carry the label, with no LIVE badge, viewers, platform or Streamer
- [x] A verified Stream and a synthetic entry on the same coin keep their own markets
- [x] Unverified ordinary Streams stay hidden, and existing Stream views are unchanged
- [x] Buy, sell and claim views work for a synthetic market through the existing screen model
- [x] Game Day tests, type check and production build pass

## Resolution

Merged to local `integration/solana-game-day` at `b5840b3`, not pushed or deployed. The Streams tab, detail, shared link and overlay carry the rehearsal label, as do Positions, share cards and alerts. A Trader who holds a position can still see and claim it after the feature is turned off, provided the Streamer service is reachable. The short link now opens the market when there is no referral, for any market id.

Tests on the merged branch: Game Day 407, with a clean type check and production build. An early version was seen in Chrome against a local stub. The position restore, a browser trade or claim, the rendered share image and OBS have not been checked in a browser.
