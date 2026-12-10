# 01: Workspace and the screen on fixtures

**Source:** [the spec](../../memecoin-game-day/spec.md).

**Blocked by:** None (can start immediately)

**Status:** resolved

**Assignee:** MrSufferer

**What to build:** the prefactor every later ticket stands on, in the Flashstep repo. An Anchor 1.2.2 workspace with an empty Readings program and a plain Rust maths crate; a new frontend package on `@solana/kit` 8.6, `@solana/kit-plugin-wallet` and `@solana/react` 8.6 (not `@solana/react-hooks`). The prototype's timeline Game-day screen (Positions, Games, Streams tabs, header, detail panel) is ported onto a **screen model**: a pure function from a snapshot of sources (Slate cache, Jupiter positions, Predict markets, Readings, Follows, region tier, clock) to the view. In this ticket the snapshot comes from fixtures, so the whole screen is demoable with no chain or Jupiter. The prototype's view-model shapes (from the throwaway prototype) are the starting types:

```ts
type GameStatus = "upcoming" | "live" | "awaiting" | "claimable" | "done";
type MarketStatus = "opens" | "trading" | "closed" | "yes" | "no" | "split";
type Line = { value: number; maxWin: number; maxLoss: number; claimable: number };
type Exposure = { real: Line; demo: Line }; // never summed
```

- [ ] The workspace builds and its test runners (cargo test, Anchor/LiteSVM, the frontend unit runner) run in CI
- [ ] The screen renders all three tabs from a fixture snapshot, with no wagmi, viem or SE-2 code carried over
- [ ] The prototype's scenes (live, new, stale, crank-late, readonly, blocked, no-devnet) exist as screen-model fixture tests asserting the view, not component internals
- [ ] Components hold no logic the screen model doesn't own
- [ ] Prices show in cents and amounts in $ (ADR 0007); USDC and Demo USDC are never summed in the header

## Resolution

Merged to Flashstep `integration/solana-game-day` at 691b4d1. Adds `packages/solana` (Anchor 1.2.2 workspace, an empty Readings program, the `game-day-math` crate) and `packages/game-day` (a kit 8.6 frontend whose screen model `buildScreen(snapshot, ui)` runs on fixtures, with 37 tests). Not ported yet: the sign-in, first-trade, deposit and share sheets and the stream player. The CI workflow `.github/workflows/solana.yml` has not been run.
