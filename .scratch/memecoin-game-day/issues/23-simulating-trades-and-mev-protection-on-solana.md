# Simulating trades and MEV protection on Solana

Label: wayfinder:research
Type: research
Status: resolved
Blocked by: none
Assignee: MrSufferer

## Question

The request's tooling path asks us to "simulate proposed trades, and consult MEV protection". Answer from Solana's docs (https://solana.com/docs/defi/mev-protection, https://solana.com/docs/rpc/websocket, https://solana.com/docs/frontend/react-hooks) and primary sources:

- How to simulate a trade before signing it (simulateTransaction with account return, compute and balance-change preview), for our own pm-AMM instruction and for a Jupiter Prediction `POST /orders` transaction.
- What MEV threats apply to a small AMM trade on Solana (sandwiching through Jito bundles, the end of the public mempool, private RPCs or Jito's don't-front flag, slippage bounds).
- Which mitigations a frontend and program should use.
- How RPC websocket subscriptions (accountSubscribe, programSubscribe, logsSubscribe) and `@solana/react-hooks` fit live position and price updates, and their limits for a screen with many markets.
- How `@solana/react-hooks` relates to the `@solana/kit-plugin-wallet` + `@solana/react` stack chosen in [The program and frontend stack on Solana](12-the-program-and-frontend-stack-on-solana.md), and whether that choice should change.

## Solana skills

solana-dev: frontend.md, kit/react.md, transactions-v1.md, security.md.

## Resolution

Simulate the exact unsigned message (`sigVerify: false`, base64) and block signing on `err`; for Jupiter `/orders` the simulation only previews the deposit, not the keeper fill. Sandwiching via Jito bundles is the main MEV risk for a small AMM trade: enforce a min-out slippage bound in the program, use a trusted RPC, and optionally add a `jitodontfront` account. Use `useTrackedDataSWR` for the open market and position, and one filtered `programNotifications` or `getMultipleAccounts` for many-market screens. The research/12 stack (`@solana/kit-plugin-wallet` + `@solana/react`) stands; `@solana/react-hooks` (framework-kit) is the stale path. Details and Unverified list: [research/23](../research/23-simulating-trades-and-mev-protection-on-solana.md).
