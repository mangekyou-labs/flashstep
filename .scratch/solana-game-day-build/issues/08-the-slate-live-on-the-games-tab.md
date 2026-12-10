# 08: The Slate, live on the Games tab

**Source:** [the spec](../../memecoin-game-day/spec.md).

**Blocked by:** 01

**Status:** resolved

**Assignee:** MrSufferer

**What to build:** the Slate service and the Games tab on live data. A long-running server (not serverless, separate from the Crank) polls Jupiter's Prediction API with our key (5 s for live or held Games, 30 s upcoming, 5 min Slate list) and builds the Slate: allowlisted league slugs, moneyline volume ≥ about $10k, the 06:00–06:00 UTC game day, live Games kept until Full time. A script builds the Team registry from Jupiter's events, fixed by hand where names clash. The service pushes one SSE stream per browser plus cached JSON for a 5 s polling fallback. The Games tab shows Live now / Later today / Finished cards with score, minute, "Score via Jupiter from Polymarket, may be delayed" and three prices in cents.

- [ ] Tests run the service against a fake Jupiter serving recorded responses, including slow and down
- [ ] Past twice its target a price greys with "as of 0:14"; "Game prices delayed" and "Scores delayed" banners per source
- [ ] Jupiter calls don't grow with connected browsers
- [ ] Plain-text team names only, never crests or league marks; `team.color` at most as an accent
- [ ] The league slugs are checked against the API at build time, and the allowlist and registry are config
- [ ] Polymarket's own feeds are not used

## Resolution

Merged to Flashstep `integration/solana-game-day` at b617c60. The new `packages/slate-service` serves an SSE stream at `/stream`, cached JSON at `/slate` and `/teams`, and the Games tab reads it. It is tested against a fake Jupiter HTTP server (20 tests), and it was exercised once against the real API without a key (8 league slugs checked, 159 teams). Unverified: the shape of the in-play `/events/scores` response. User steps: get a Jupiter API key (Developer tier likely), and find a long-running host for the service.
