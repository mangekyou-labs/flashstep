# 18: Launch-scale live data

**Source:** [the spec](../../memecoin-game-day/spec.md).

**Blocked by:** 13

**Status:** resolved

**Assignee:** MrSufferer

**What to build:** move chain subscriptions from the browser to the Slate service. It holds one `programSubscribe` each on Jupiter Position accounts, Predict markets and the Readings program, filters to connected Traders and fans out on the same SSE stream, so a browser opens one connection. The freshness promises stay (positions and Stream prices within one slot).

- [ ] A load test with 1,000 simulated Traders keeps the one-slot promise and Jupiter calls scaling with trades, not watchers
- [ ] Falls back to browser subscriptions if the service's subscription drops
- [ ] The resolution records whether LaserStream gRPC is needed

## Resolution

Merged to Flashstep `integration/solana-game-day` at `c7f6e9a`. Slate shares Solana program subscriptions for Positions, Predict markets and Readings over its SSE stream. Browsers fall back to direct subscriptions during an outage. Across 1,000 simulated connections, the seeded updates arrived at the intended recipients within 400 ms with no Jupiter calls added by fan-out. Game Day passed 301 tests, Slate passed 61, and both type checks passed.

Standard WebSockets met the local target, so LaserStream is deferred pending production measurements. Signed-in clients hydrate Jupiter metadata at sign-in and after trades or claims. A Position in an unknown market needs that refresh to appear, and Reading updates carry the finalized summary. The load test starts at the upstream subscription callback. Provider latency and recovery still need production validation.
