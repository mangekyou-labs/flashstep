# The program and frontend stack on Solana

Label: wayfinder:research
Type: research
Status: resolved
Blocked by: none
Assignee: MrSufferer

## Question

What stack builds this product on Solana, starting from the solana-dev skill's defaults and checking them against this repo?

Cover:
- **Program**: Anchor 1.2 versus Pinocchio for markets that open and settle every few minutes across many Streams; the account layout the Base Round and Readings designs map to (`packages/foundry/contracts/readings/`, `PredictionMarket.sol`); which Foundry tests and fuzz properties carry over as LiteSVM, Mollusk, Surfpool or Trident tests.
- **Settling on time**: what live crank or scheduler options exist on Solana today (Clockwork's successors, TukTuk, a self-run crank with Solana Keychain), their cost and failure modes.
- **Frontend**: how to keep the Kalshi-style UI in `packages/nextjs/app/prototype/market` while replacing SE-2/wagmi with @solana/kit 8 + `@solana/kit-plugin-wallet` + `@solana/react`, whether the Next.js app stays in this monorepo or moves out, and transaction v1 wallet support.
- **Onboarding**: embedded or social-login wallets for Stream viewers with no wallet, and Kora for sponsored fees.
- **Live data**: RPC websockets versus Geyser/gRPC (Yellowstone) versus an indexer (Helius, Triton) for ticking prices, positions and countdowns; free tiers and limits.

End with the recommended stack and what in the repo survives.

## Solana skills

Call the solana-dev skill and read compatibility-matrix.md, programs/anchor.md, programs/pinocchio.md, programs/design-patterns.md, frontend.md, kit/plugins.md, transactions-v1.md, testing.md, kora.md and keychain.md. Use the Solana MCP server if it is available.

## Resolution

Build with Anchor 1.2.2 (Pinocchio only if measured compute units demand it): one program with GlobalConfig, Stream, Market, Position and Reading accounts, a per-market USDC vault, and a permissionless `public_settle_market` with a refund path and no `report()`. Put the price curve and market-cap math in a plain Rust crate so proptest and cargo-fuzz carry over the Foundry fuzz properties; instruction tests use LiteSVM or Mollusk, Trident covers write-once Readings and solvency, and Surfpool gives the mainnet fork and time travel. The frontend is a new workspace package on `@solana/kit` 8.6.0, `@solana/kit-plugin-wallet` 0.23.0 and `@solana/react` 8.6.0, using RPC websockets (`useTrackedDataSWR`) for live data. Trades go through a `version: 0` client, because wallet support for transaction v1 is uneven and Kora's released servers reject v1. The crank is our own bot with a Keychain signer, with settle open to anyone; TukTuk is an optional second scheduler and Clockwork looks dead.

From the repo, the prototype UI (`app/prototype/market`, which has no wallet imports), the Next/React/Tailwind base, the Reading and Round designs, and the test cases and fuzz properties as specs all survive. The Solidity as running code, the YES/NO ERC-20 and owner-reports model, wagmi, viem, RainbowKit, the scaffold hooks, `deployedContracts.ts`, `integralQuote` as written (it must be re-ported to the Solana curve), and Uniswap `observe()` do not. Embedded wallets (Privy or Phantom Connect) plus Kora or a small own fee-payer relay are the onboarding options, to be picked by a spike.

Unverified: TukTuk mainnet status, audit and per-task cost; Kora v1 support (its docs returned 429); whether Phantom or Solflare sign v1; whether any embedded-wallet SDK works with `@solana/kit-plugin-wallet`, and their pricing; websocket and gRPC limits beyond Helius; CU cost of the ported curve; slot-based lookbacks (ticket 10).

Details and sources: [research/12-the-program-and-frontend-stack-on-solana.md](../research/12-the-program-and-frontend-stack-on-solana.md)
