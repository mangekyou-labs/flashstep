# 12: Game settlement and other held markets

**Source:** [the spec](../../memecoin-game-day/spec.md).

**Blocked by:** 11

**Status:** resolved

**Assignee:** MrSufferer

**What to build:** a Game from full time to claimed. The state moves Live → Full time, waiting for Polymarket → Claimable when the leg's `MarketResult` PDA (seeded from the position's `marketIdHash`) appears; the Trader claims in-screen through the proxy. Every football position the wallet holds through Jupiter (totals, spreads, exact score…) shows on its Game, can be sold and claimed, but can't be added to. A held Game stays on the screen until claimed, whatever day it belonged to.

- [ ] Claimable flips from chain, not from polling `/positions`
- [ ] A Split result pays 50¢ a share on the screen and at claim
- [ ] The screen notes that Jupiter's keepers auto-claim a win within 24 hours
- [ ] Non-football Jupiter positions are not shown
- [ ] Screen-model tests cover each state and the held-Game carry-over

## Resolution

Merged to Flashstep `integration/solana-game-day` at 4822de5.

**Built:**
- A Game becomes Claimable only once Jupiter's onchain `MarketResult` exists (PDA `["market_result", marketIdHash]`). The live screen polls it every 5 s with `getMultipleAccounts`; it doesn't use a websocket subscription.
- On a Split, both sides pay 50¢ a share everywhere.
- The auto-claim note shows under Ready to claim and in the Game detail.
- Non-football events in the `held=` list are dropped by the Slate service.
- Totals, spreads and other football markets show on their Game and can be sold, but there's no buy path.
- The order proxy builds claims (Full tier only). The browser simulates, signs and sends each claim over RPC.
- Below Full, Claim is disabled and points at the 24 h auto-claim.
- `settlement.test.ts` covers every state.

**Acceptance criteria:** all five done.

**Tests:** game-day (238), slate (46), account (34) and crank (99), with type checks clean.

**Unverified:**
- These were tested only against fakes and the public docs: the Jupiter position fields (`eventId`, `marketIdHash`, `markPriceUsd`, `marketMetadata.title`), the `POST /positions/{pk}/claim` response, and when `MarketResult` appears.
- The "Clear" row on a lost position only shows a toast, on the assumption that Jupiter closes lost positions itself.

**User step:** hold one real $5 Game position through settlement and claim it once.
