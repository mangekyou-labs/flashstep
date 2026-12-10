# Can a program read Jupiter's result onchain

Label: wayfinder:research
Type: research
Status: resolved
Blocked by: none
Assignee: MrSufferer

## Question

Does Jupiter's prediction-market program on Solana record each market's settlement onchain in an account that another program can read? Find its program id, whether its IDL is published, the account layout holding market status and the winning outcome, who writes it, how soon after the underlying Polymarket or Kalshi resolution it lands, and whether it can be revised. Is there an onchain record of each market's current price, or only the API? The answer decides whether Game-day combos across a Trader's Games can settle with nobody reporting.

## Solana skills

solana-dev: kit/overview.md and the public-RPC lookups (getAccountInfo, getProgramAccounts on the program), programs/design-patterns.md (reading another program's accounts safely, owner checks).

## Resolution

Yes. Jupiter's Anchor program `3ZZuTbwC6aJbvteyVxXUS7gtFYdf7AuXeitx6VyvjvUp` publishes its IDL onchain and writes a read-only `MarketResult` PDA (seeds `["market_result", market_id]`, `outcome` 0 No / 1 Yes / 2 Split / 3 Refund) via a Jupiter authority key, about a minute after Polymarket closes the market (one sample). No instruction revises it, but the program is upgradeable. There is no onchain per-market price or status account, only the API. Open: mapping the 32-hex onchain `market_id` from the API's `POLY-...` id. Full notes: [research/19](../research/19-can-a-program-read-jupiters-result-onchain.md).
