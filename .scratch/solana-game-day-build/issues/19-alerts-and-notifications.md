# 19: Alerts and notifications

**Source:** [the spec](../../memecoin-game-day/spec.md).

**Blocked by:** 10, 13

**Status:** resolved

**Assignee:** MrSufferer

**What to build:** price alerts and settlement notifications as settings in the account menu, not on the screen. A signed-in Trader can be told when a held position settles or becomes claimable, and when a chosen market crosses a price in cents.

- [ ] Off by default; set per Trader
- [ ] A notification deep-links to the market's detail
- [ ] No "bet" or "odds" wording; Demo stays labelled Demo

## Resolution

Merged to Flashstep `integration/solana-game-day` at 1fe4e44.

**What's built:**
- The account service stores alert settings per account. `GET|PUT /alerts` need a session, and malformed rules are refused (cents 1–99, at most 20 rules).
- The account menu has an Alerts section: a settlement checkbox, and price alerts (market, above/below, cents).
- Settlement alerts fire once, when a held Game becomes claimable or a held Stream market settles.
- Price alerts fire on a crossing. The first look only sets a baseline.
- Each notice deep-links to `/?open=game:<id>` or `/?open=market:<id>`. Stream notices are prefixed "Demo:", and a test asserts that neither "bet" nor "odds" appears.

**Criteria:** all three done.

**Tests:** account (38), game-day (265), crank (110) and slate (46), with type checks clean.

**Limits:**
- Notices are an in-app toast plus the browser Notification API, so they arrive only while the app is open. Delivery with no tab open would need Web Push (VAPID keys, a service worker and a server-side watcher). The ticket doesn't ask for it.
- The notification hook is untested, and nothing was run in a browser.
- Stream alerts start working only once live Streams exist; the live snapshot has `streams: []` for now.
- The `?open=` link format may need reconciling with ticket 15's deep links.
