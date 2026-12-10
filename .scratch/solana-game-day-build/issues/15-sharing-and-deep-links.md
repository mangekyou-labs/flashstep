# 15: Sharing and deep links

**Source:** [the spec](../../memecoin-game-day/spec.md).

**Blocked by:** 09, 13

**Status:** resolved

**Assignee:** MrSufferer

**What to build:** a Trader shares a market or a position from the detail panel. The server renders Open Graph cards: side, entry in cents, current price or result, return as a percentage ($ only if switched on), never an address ("a Trader"), plain team names, "Settled by Polymarket" or "Demo", no "bet" or "odds". The Share sheet offers Copy link, X, Telegram and the native share sheet. A link opens the Game-day screen with that market's detail over the visitor's own first screen, under their tier; a position link shows the shared card, never the sharer's live position. `/t/<team>` and `/l/<league>` add a local Follow with an Undo toast.

- [ ] Preview images render even for a Nothing-tier visitor's link, while the visitor sees the block page
- [ ] A settled market's link shows its result and live suggestions
- [ ] Demo USDC never shows as dollars on a card
- [ ] Links open correctly inside X's and Telegram's in-app browsers

## Resolution

Merged to Flashstep `integration/solana-game-day` at `968ebdf`. Game and Stream links open the market in the visitor’s own screen and respect their region tier. Position links carry an anonymous snapshot, with explicit opt-in for dollar amounts on Game cards. Team and league links add a local Follow with Undo. All 297 Game-day tests and the type check passed. Chromium smoke tests covered mobile and desktop layouts, simulated X and Telegram user agents, and verified the settled result, suggestions and share targets. HTTP smoke testing confirmed that a Nothing-tier visitor gets a block page while the preview PNG remains available. Actual X and Telegram WebViews and the OS share sheet remain for the demo rehearsal.
