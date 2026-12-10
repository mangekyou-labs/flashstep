# 04: One Up or down market, traded and resolved on devnet

**Source:** [the spec](../../memecoin-game-day/spec.md).

**Blocked by:** 01, 03

**Status:** resolved

**Assignee:** MrSufferer

**What to build:** the tracer bullet for Stream markets, phase 1. The Crank's market-keeper creates a Predict market (`GV1FMG…`, devnet) for an Up or down Template on a coin we pick, at least 300 s before `end_ts` = Cutoff, with its resolver key as `market.authority`, and deposits the $50 seed at 50¢ only when the start lookback closes. A Trader connects an installed wallet, taps "Get $100 demo USDC" (Predict's faucet, Kora pays the fee), buys or sells YES or NO from the Streams tab card with a simulated preview, and after the end Reading the Crank calls `resolve_market` from the two Readings; the Trader claims. The Predict client is either the bridged `@pm-amm/sdk` or a Codama client from the IDL.

- [ ] Before the start Reading the card shows "Opens in …"; Windows are 5 and 15 minutes only
- [ ] The ticket simulates the exact unsigned transaction and refuses to sign on error
- [ ] `min_output` = simulated output × (1 − tolerance), 2% default, changeable; the SDK's float estimate is display only
- [ ] Stream trades go through a trusted SWQoS RPC with `jitodontfront`
- [ ] Every transaction names `solana:devnet` through Wallet Standard; a wallet that can't sign devnet sees "Your wallet doesn't support the demo network"
- [ ] The market and position carry the Demo badge; a one-time Predict disclosure sheet shows before the first Stream trade
- [ ] The detail panel says "Demo. Settled by our crank from Readings." and names the resolver key
- [ ] A test on Surfpool/LiteSVM drives a scripted price path and asserts the reported result
- [ ] The early-seed gap (anyone may deposit) is disclosed in the Predict disclosure

## Resolution

Merged to Flashstep `integration/solana-game-day` at f4c59d1. New `packages/predict-client` (hand-encoded from the deployed Predict IDL, no web3.js), `crank-service/src/keeper*.ts` (create, seed at the start Reading, resolve from Readings), and screen-model changes in `packages/game-day`. Proven offline: `keeper.surfpool.test.ts` runs the real devnet Predict binary; a rising scripted path resolves Yes and pays the YES holder, a falling one resolves No. Windows typed to 5 and 15; trades simulate the exact tx and refuse to sign on error; `min_output` = simulated output x (1 - tolerance), 2% default; every tx names `solana:devnet` with the "doesn't support the demo network" message; Demo badge, one-time Predict disclosure (including the early-seed gap) and the "Demo. Settled by our crank from Readings." panel naming the resolver key. Tests: `yarn predict:test` (29), `crank:test` (27), `game-day:test` (60), `crank:test-surfpool` (3, needs `bash packages/solana/scripts/fetch-predict.sh` first), plus type checks. **Partial:** (1) no SWQoS provider is chosen; `jitodontfront` is on every swap and sends go only to a configured trusted URL. (2) The live app isn't wired: no live Stream cards, faucet button, wallet runtime or Predict chain subscription yet, though `executeStreamTrade` and `claimFaucet` handlers exist. (3) The Split 50¢ top-up isn't built (a Split resolves No); ticket 05 covers it. Nothing was deployed. Devnet run steps are in USER-STEPS.md.
