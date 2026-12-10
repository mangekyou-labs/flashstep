# 16: Streamer overlay, short links and Copy for chat

**Source:** [the spec](../../memecoin-game-day/spec.md).

**Blocked by:** 14, 15

**Status:** resolved

**Assignee:** MrSufferer

**What to build:** viewers reaching the screen from a broadcast. The console gives the Streamer a browser-source URL showing live prices on their open markets, a short link and QR per market, and the result when one settles. Each short link is tagged with its Streamer; first touch is kept 30 days in a cookie and tied to the wallet at sign-in, never paid. **Copy for chat** gives one line such as "Will $COIN be up in 15 min? 52¢ → link".

- [ ] The overlay updates within one slot of a price change and shows YES, NO or Split on settle
- [ ] Attribution is recorded at sign-in and a later link doesn't overwrite it
- [ ] The overlay works as a browser source in OBS

## Resolution

Merged to Flashstep `integration/solana-game-day` at `2b0ee64`. The console provides a browser overlay, QR codes, short links and Copy for chat. Account Service associates first touch with the verified wallet at sign-in and keeps it when a later link is followed. Game Day, Account, Crank and Slate passed 513 tests and their type checks. A Chromium smoke test rendered the transparent overlay and QR, showed a price change at slot 301 and Split at slot 302, and followed a short link to the existing market detail. Native OBS and live provider latency remain for device and deployment testing.
