# The contract and frontend stack on NEAR

Label: wayfinder:research
Type: research
Status: resolved
Blocked by: none
Assignee: MrSufferer

## Question

On NEAR, what can the market contracts and the existing Next.js frontend be built with, and what does each choice keep from the current Solidity and Scaffold-ETH 2 code?

Cover:
- **Native NEAR contracts** (near-sdk Rust, and JS if still supported): the async cross-contract call model and what it means for settling from a pool or oracle read, storage staking, gas and block time, and testing tools (sandbox, workspaces).
- **EVM options on NEAR** (Aurora and any others): could the Solidity Readings and Round contracts deploy there almost unchanged? Can they read NEAR-native pools or oracles? Would a hackathon count it as "built on NEAR"?
- **Frontend**: wallet connection (wallet selector, NEAR Connect, or whatever is current), reading contract views, and listening for events or indexing (NEAR Lake, indexers, RPC). How much of SE-2's `packages/nextjs` (hooks, `deployedContracts.ts` pattern, `~~` alias) survives, versus a replacement scaffold (for example create-near-app).
- **Keepers**: any built-in way to schedule or trigger a call (for example settle) on NEAR, or what a bot costs.

End with a short recommended stack and what it drops from this repo.

## Resolution

Build native: near-sdk-rs (Rust only; near-sdk-js was archived and deprecated on 2026-10-30) tested with near-sandbox and `fast_forward`, a create-near-app Next.js frontend using NEAR Connect (`@hot-labs/near-connect`, since Wallet Selector is deprecated) and near-api-js v7, a keyed FastNEAR RPC (the near.org RPCs are deprecated), Neardata or Goldsky for the live feed (NEAR Lake stopped indexing in March 2026), and a keeper bot calling a permissionless `settle` (no built-in scheduler; CronCat looks stale). Cross-contract reads are async (call, then a private callback in a later block), so settling from an oracle is a two-step flow with a "settling" state. From this repo only the UI components, the Next/React/Tailwind base and the Reading design survive; wagmi, viem, RainbowKit, scaffold hooks, `deployedContracts.ts` and the Solidity Readings do not port.

The bigger finding is that the Uniswap-v3 TWAP Readings have no NEAR equivalent: Pyth and the Outlayer oracle show no TWAP, and Ref/Rhea DCL pools showed no observation accumulator, so spot pool prices are cheaply movable (Rhea Lend was exploited that way in April 2026). Aurora would keep the Solidity and SE-2 code almost unchanged, but it is quiet (TVL about 99% below peak, a 3-hour outage in July 2026) and cannot read NEAR-native pools without an async cross-contract precompile. It stays a fallback.

Unverified: current gas price and NEP-536 refund fee; whether the hackathon counts Aurora as "built on NEAR"; whether Ref DCL has any TWAP view; the Aurora XCC interface; CronCat maintenance status.

Details and sources: [research/02-the-contract-and-frontend-stack-on-near.md](../research/02-the-contract-and-frontend-stack-on-near.md)
