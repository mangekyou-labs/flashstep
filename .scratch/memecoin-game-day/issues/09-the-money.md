# The money

Label: wayfinder:grilling
Type: grilling
Status: resolved
Blocked by: 11, 05, 18
Assignee: MrSufferer

## Question

What does a Trader stake (SOL, USDC, the coin itself), how does the screen show money now that [ADR 0002](../../../docs/adr/0002-cents-are-the-chance-eth-is-the-money.md) names ETH, who pays transaction fees (the Trader, or the product through Kora), and how does the product earn (a fee on stakes or pots, a Streamer share, nothing for the hackathon)? The Game already trades in USDC through Jupiter ([How the Game works](07-how-the-game-works.md)), so say whether Stream markets match it and keep the Trader in one currency.

Settled by [The Stream market Templates](05-the-stream-market-templates.md): Stream markets are USDC on classic SPL Token. The trade fee is set by [How Stream markets trade on the pm-AMM](17-how-stream-markets-trade-on-the-pm-amm.md): Predict's fixed 2% in phase 1 (half to Predict's DAO, half to us), and a flat 5% default per market in the fork. [The LP vault](18-the-lp-vault.md) splits it 80% to the vault and 20% to the product; [The Streamer flow](08-the-streamer-flow.md) gives the Streamer a cut of the product's 20% on their own markets (suggested half, so 10% of the fee, paid at `settle`, phase 2 only); fix that figure here, and decide whether the Kora-sponsored `open_market` fee and rent come out of the product's share, and whether the Crank's cost comes off the top or out of the product's share. [Running the crank](14-running-the-crank.md) takes the Crank's cost per market out of fees before the LP split in phase 2. It is about 0.002 SOL in onchain fees per market, plus fixed RPC plans; set the figure here. Still to set here: how a Trader holding only SOL gets to USDC, who pays transaction fees, and how the screen shows one balance across Jupiter positions, Stream markets and an LP vault share.

## Solana skills

solana-dev: tokens.md and payments.md (SOL versus USDC vaults, ATAs, decimals), kora.md (sponsored fees, paying fees in USDC), security.md (fee and payout accounting).

## Resolution

Resolved 2026-12-07 by grilling. The Jupiter facts below come from developers.jup.ag `.md` pages fetched on 2026-12-07 (create-order, open-positions, claim-payouts, swap order-and-execute, swap gasless). The Prediction API is in beta. No research file was written.

**Currency: USDC only.** Games use USDC as Jupiter's deposit mint (the default; JupUSD is not offered). Stream markets use classic SPL Token USDC. Nobody stakes SOL or the Stream's coin. **[ADR 0007](../../../docs/adr/0007-cents-are-the-price-usdc-is-the-money.md)**, "Cents are the price, USDC is the money", supersedes ADR 0002 here:
- share prices and chances show in cents;
- every amount shows in $, with "USDC" named at deposits and balances;
- the buy button shows the $ amount, never cents.

**Phase 1 runs two currencies and never adds them together.** Games trade real USDC on mainnet, and Stream markets trade Predict's mock USDC on devnet.
- The screen shows **USDC** and **Demo USDC** as separate balances.
- Every Stream position is tagged "Demo".
- Exposure has a real line and a demo line.
- Phase 2 merges them.

**The balance bar.** The top of the screen shows:
- **Available**: USDC in the wallet;
- **In positions**: what selling everything now would return, across Games and Streams;
- **Max win / Max loss**: the Exposure.

The Liquidity card stays outside these totals, as decided in [The LP vault](18-the-lp-vault.md). In phase 1 every figure is split into real and demo.

**Getting to USDC.**
- A **"Get USDC"** step on the screen swaps SOL to USDC through Jupiter's swap API (`/swap/v2/order`). It keeps about **0.02 SOL** back for Game transaction fees.
- We set neither `payer` nor a referral, so Jupiter's own gasless sponsorship can cover a Trader with under 0.01 SOL on a swap of about $10 or more. Setting a referral would turn that sponsorship off.
- Phase 1 adds a **"Get demo USDC"** button that calls Predict's mock-USDC faucet.
- A fiat on-ramp is out of scope.

**Who pays transaction fees.**
- **Games:** the Trader pays in SOL. Jupiter's `POST /orders`, sell and claim calls have no fee-payer field, and the examples sign with the owner only. Putting Kora in as fee payer on a Jupiter transaction is unverified and left out of the design. A winning position nobody claims within 24 hours is auto-claimed by Jupiter's keepers at no fee, so a Trader never has to sign a claim.
- **Stream markets, phase 1:** Kora sponsors devnet fees for free, so a demo Trader needs only Demo USDC.
- **Stream markets, phase 2:** Kora is the fee payer and the Trader pays the fee in USDC (Kora's `margin` pricing). Kora also fronts the ~0.002 SOL rent for each YES or NO token account and gets it back when the account closes at claim or sell-out. The Trader never sees rent. Our cost is float, not spending. Transactions are v0, because Kora rejects v1 ([The program and frontend stack on Solana](12-the-program-and-frontend-stack-on-solana.md)).
- **Streamer `open_market` (phase 2):** Kora pays the fee, and the market's account rent comes from the product's share and is refunded when the market closes ([The Streamer flow](08-the-streamer-flow.md)).

**How the product earns.**
- **Phase 1:** nothing real. Predict's 1% creator share reaches our crank as mock USDC.
- **Games:** nothing, in either phase. Jupiter's Prediction API has no integrator or referral fee. We won't add our own transfer to Jupiter's transactions, because rebuilding them is unverified and would put a hidden charge on the Trader.
- **The swap:** no referral fee, so Jupiter's gasless sponsorship stays on.
- **Phase 2:** the 5% Stream-market fee is split three ways:

  | Share | Goes to |
  |---|---|
  | 80% | the LP vault, gross |
  | 10% | the Streamer who opened the market, paid at `settle` |
  | 10% | the product |

  The product's 10% pays the Crank (about 0.002 SOL ≈ $0.35 per market), Kora sponsorship and rent float. This revises [Running the crank](14-running-the-crank.md), which had taken the Crank's cost off the top before the LP split. At break-even turnover of about $250, a market makes about $12.50 in fees, so the product keeps about $1.25 before the Crank's ≈$0.35. Revenue is therefore the product's 10% of Stream-market fees and nothing else.

Properties to re-prove in Rust (phase 2):
- the fee splits exactly 80/10/10 and the shares sum to the fee;
- the Streamer's and the product's shares never draw on the vault's USDC;
- closing a token account returns its rent to whoever fronted it.
