# Use Predict or build our own pm-AMM

Label: wayfinder:grilling
Type: grilling
Status: resolved
Blocked by: 16
Assignee: MrSufferer

## Question

Stream markets trade on a dynamic pm-AMM ([ADR 0006](../../../docs/adr/0006-stream-markets-trade-on-a-dynamic-pm-amm.md)). Do we write that program ourselves, or build on Predict (predict-pm-amm.dev, `sparkfun-labs/pm-amm`), an open pm-AMM already running on Solana? The aim is a grant demo, fast.

## Resolution

Decided with the user on 2026-12-04: **two phases.**

1. **Grant demo: Predict as it is, through `@pm-amm/sdk`, on devnet.** We open each Stream market on Predict. That makes our crank key its `market.authority`, and the crank resolves it from the Readings after `end_ts`. The screen labels these markets as settled by our crank. Our build effort goes into the Game-day screen, which is what the request is about. No LP money is at stake. That suits the unmeasured trading volume ([The pm-AMM and LP economics](16-the-pm-amm-and-lp-economics.md)) and the legal gate ([Eligibility, jurisdiction and sports data terms](21-eligibility-jurisdiction-and-sports-data-terms.md)).
2. **After the grant: fork the MIT code.** The fork settles from Readings inside the program, so nobody reports. It routes fees to the LP vault and enforces the Liquidity cap. It gets an audit before real money.

We do not write a pm-AMM from scratch. Predict's maths (I80F48 fixed point, an inverse-CDF lookup table and Newton solvers), its 266 tests and its SDK already cover that work.

Facts checked in the repo on 2026-12-04 (`README.md`, `MAINNET.md`, `HACKATHON.md`, `anchor/programs/pm_amm/src/instructions/resolve_market.rs`, `initialize_market.rs`):

- **Program and deployment:** program `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` runs on devnet (mock USDC `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`, faucet in `HACKATHON.md`). The same id runs on mainnet with real USDC as a self-described "trust-based POC": one key resolves each market, one key can upgrade the program, and there is no audit.
- **Who creates and resolves:** anyone can create a market. `resolve_market` requires `market.authority == signer` and `now >= end_ts`. The authority is whoever created the market, so it is set per market, not by one global admin.
- **Fees:** 2% on swaps between USDC and YES/NO, split 50% to Predict's DAO and 50% to the market creator, which would be us. YES↔NO swaps are free. Nothing goes to liquidity providers. The README does not say whether the rate can be set per market.
- **Liquidity providers:** they deposit USDC for shares, and the first deposit sets L_0 at the seed price. Withdrawing returns YES+NO tokens. Liquidity released as L shrinks is paid out in YES+NO. Predict's site states the same loss of about half the starting money that our research found.
- **SDK stack:** the SDK depends on `@solana/web3.js` and `@anchor-lang/core`, not our `@solana/kit` stack. We either bridge them or generate a kit client from the IDL with Codama.
- **Not checked:** how trading stops near `end_ts` (the swap uses `end_ts - now`), whether the swap takes a slippage bound, and whether the fee can be set per market.

**Cost of phase 1:** a Stream market's result is reported by our key, which breaks "nobody reports" (ADR 0005) until the fork. Fees go to Predict's DAO and to us, not to Liquidity providers, and there is no LP vault.
