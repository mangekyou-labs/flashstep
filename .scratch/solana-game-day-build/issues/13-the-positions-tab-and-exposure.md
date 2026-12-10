# 13: The Positions tab and Exposure

**Source:** [the spec](../../memecoin-game-day/spec.md).

**Blocked by:** 05, 07, 12

**Status:** resolved

**Assignee:** MrSufferer

**What to build:** the default tab over real data. Ready to claim on top; one row per position, next to settle first, with a one-line status, value, P/L and Sell, a single countdown format and a state dot (green claimable, amber under two minutes, grey otherwise). The header shows value, P/L and cash for Games (USDC) and Streams (Demo USDC), never summed. Four links: **Win and loss limits** (if sold now, most to win, most to lose, per currency), **What if** (pick results for held Games, see Exposure change; prices nothing), **Liquidity** (Predict positions, outside the totals), **How things settle** (About settlement with program ids, upgrade authorities, crank keys and the Readings program; the eight Known risks).

- [ ] Exposure is computed in the screen model and tested: Split at 50¢, Liquidity excluded, real and demo separate
- [ ] Tapping a row opens the detail panel with Sell or Claim
- [ ] The Known risks page is public and matches the spec's list
- [ ] Stream rows carry a small "Demo" tag

## Resolution

Merged to Flashstep `integration/solana-game-day` at c9a0030.

Most of the tab already existed from ticket 01: Ready to claim, next to settle, state dots, countdowns, a header per currency, What if, Win and loss limits, Liquidity, and the Demo tag on Stream rows. This ticket added:
- `screen-model/exposure.test.ts`, which covers a Game Split at 50¢, a Stream Split at 50¢ in Demo only, Liquidity excluded, and real and Demo kept apart and never summed.
- A public `/risks` page with the spec's eight risks, in order and checked word for word.
- A public `/settle` page ("How things settle") listing program ids, upgrade authorities and Crank keys. Both pages sit outside the region gate and work signed out.

**Criteria:** all four done. Tapping a row to open the detail panel was already built and has no new test.

**Tests:** game-day (246), slate (46), account (34) and crank (99), with type checks clean. The build lists `/risks` and `/settle`.

**Partial:** `/settle` shows "Not published yet" for the Predict and Readings program ids, their upgrade authorities and the Crank keys until these are set: `NEXT_PUBLIC_READINGS_PROGRAM`, `NEXT_PUBLIC_PREDICT_PROGRAM`, `NEXT_PUBLIC_READINGS_UPGRADE_AUTHORITY`, `NEXT_PUBLIC_PREDICT_UPGRADE_AUTHORITY` and `NEXT_PUBLIC_CRANK_KEYS`. Setting them before launch is a user step.
