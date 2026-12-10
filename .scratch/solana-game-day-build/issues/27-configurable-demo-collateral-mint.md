# 27: Configurable Demo USDC collateral mint

**Source:** [Ticket 17 hosted preflight findings](17-demo-rehearsal.md#hosted-preflight-findings-2026-12-10).

**Blocked by:** None (can start immediately)

**Status:** resolved

**Assignee:** MrSufferer

**Skills:** `solana-dev`.

**What to build:** Phase 1 uses the public Predict faucet at `https://pm-amm.xyz`, which mints `8m8VRDdvuxE4MQZBX8RqKMpuwqBYTQiME7n85Mw73j6A`. Today `DEVNET_MUSDC` (`3WQ8hC…`, `packages/predict-client/src/instructions.ts`) is hard-coded. `packages/game-day/src/streams/predict-live.ts` uses it for the market collateral check and trade and claim building. `LiveGameDay.tsx` enables live Predict only when `NEXT_PUBLIC_DEMO_MINT === DEVNET_MUSDC`. `crank-service/src/keeper.ts` defaults to it. Make the Demo USDC mint one configured value: `NEXT_PUBLIC_DEMO_MINT` in the browser and a keeper/host env var such as `PREDICT_COLLATERAL_MINT` on the Crank. Require a valid address and fail closed when it's missing. Keep `3WQ8hC…` usable. Set `.env.example` and the READMEs to `8m8V…` and `NEXT_PUBLIC_PREDICT_URL=https://pm-amm.xyz`. Note that the faucet pays the ATA and sent no SOL drip on 2026-12-10.

- [ ] Markets whose collateral differs from the configured mint are still refused
- [ ] Buy, sell, claim and the keeper seed use the configured mint, with tests for both mints
- [ ] Existing Game Day, predict-client and crank tests pass

## Resolution

Merged to Flashstep `integration/solana-game-day` at `2672e97`. `collateralMintFromEnv` in predict-client parses the mint and fails closed. The Crank reads the required `PREDICT_COLLATERAL_MINT`. The browser enables live Predict only when `NEXT_PUBLIC_DEMO_MINT` is a valid address, and uses it for the collateral check, buy, sell and claim. Markets with any other collateral are refused. `3WQ8hC…` stays usable. The READMEs name `8m8V…` and `NEXT_PUBLIC_PREDICT_URL=https://pm-amm.xyz`. predict-client passed 51 tests, crank-service 117 and game-day 344, and the type checks are clean. Surfpool was not rerun. Ticket 26 sets `.env.example` to `8m8V…`.
