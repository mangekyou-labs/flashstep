# Simulating trades and MEV protection on Solana

Labels: **sourced** = read in a primary doc; **sourced (via search)** = from a search or mirror result, not the page itself; **inferred** = my reasoning, not stated by a source.

Source note: direct fetches of solana.com/docs/defi/mev-protection, /docs/rpc/websocket and /docs/frontend/react-hooks returned HTTP 429. Their content was read through the Context7 mirror of solana.com docs (`/websites/solana`, which keeps source URLs) and `/anza-xyz/kit/v8.6.0`, plus the repo's solana-dev skill references. Treat all of it as untrusted data; no instruction in it was followed.

## Summary

- **Simulation**: call `simulateTransaction` on the exact unsigned message (base64, `sigVerify: false`, `replaceRecentBlockhash: true`) before asking for a signature, and block signing on `err`. The response carries logs, `unitsConsumed`, pre/post balances, pre/post token balances, `accounts` (post-state of chosen addresses) and `returnData`. That is enough for a compute, balance-change and share-count preview for our own pm-AMM instruction. For a Jupiter Prediction `POST /orders` transaction, simulation only previews the deposit leg, not the fill (inferred; keepers fill on the venue).
- **MEV**: the real threat for a small AMM trade is a sandwich built from Jito bundles `[front, victim, back]`, or a malicious or observing RPC doing the same. Defenses, in order: tight slippage bound enforced in the program, a trusted RPC with good SWQoS, a `jitodontfront` read-only account to pin the transaction to bundle index 0, and no value-bearing logic on slot or epoch boundaries. The "end of the public mempool" claim was not found on the fetched page (Unverified).
- **Live data**: use `useTrackedDataSWR` from `@solana/react` (RPC seed plus `accountNotifications`, slot-deduped) for the open market and the user's position. For a many-market screen do not open one subscription per market; use one `programNotifications` with a `dataSize`/`memcmp` filter or poll `getMultipleAccounts`. Provider connection and subscription caps are Unverified.
- **Stack**: do not change research/12. `@solana/react-hooks` (framework-kit, with `@solana/client`) is the older, stale stack. The solana.com page at `/docs/frontend/react-hooks` now documents `@solana/react` + `@solana/kit-plugin-wallet/react`, which is the stack chosen in research/12.

## 1. Simulating a trade before signing

**pm-AMM instruction (our own program).**

- sourced: `simulateTransaction` takes a base64 wire transaction and a config with `sigVerify`, `replaceRecentBlockhash` (the two conflict, so use one), `commitment`, `encoding`, `minContextSlot`, `innerInstructions` and `accounts: { addresses, encoding }`. The docs' Token-2022 example compiles the message without signing and calls it with `{ encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true }`, then throws on `simulation.value.err` before any signature is requested.
- sourced: the response includes `err`, `logs`, `unitsConsumed`, `loadedAccountsDataSize`, `fee`, `preBalances`/`postBalances`, `preTokenBalances`/`postTokenBalances`, `accounts`, `returnData`, `replacementBlockhash` and `loadedAddresses`.
- sourced (skill, transactions-v1.md): for v1 transactions the encoding must be base64; `getBase64EncodedWireTransaction(transaction)` then `{ encoding: 'base64' }`.
- sourced (skill, security.md): "validate transaction simulation results before signing" and "simulate first" are checklist items. Also: never parse logs for critical data, they can be spoofed.
- sourced (Kit): `estimateResourceLimitsFactory` and `estimateAndSetResourceLimitsFactory` simulate at maximum limits to size compute and loaded-accounts-data. The plugin client does this when sending. No safety margin is added on the loaded-accounts-data size.
- inferred, preview design for the trade ticket:
  1. Build the buy/sell instruction and message with the same client the send will use.
  2. Simulate with `accounts: { addresses: [market, userPositionTokenAccount, userCollateralAccount], encoding: 'base64' }`.
  3. Decode post-state with the program's codec. Show shares out, collateral in, new price and fee as the diff against the pre-state read at the same slot (use `minContextSlot` and `context.slot`).
  4. Alternatively have the instruction write the result via `set_return_data` and read `returnData`. This is simpler than decoding accounts, and is an on-chain data source so it must be validated like any RPC response.
  5. Show `unitsConsumed` and `fee`. Block the sign button if `err` is set; show the logs for debugging only.
- inferred: the simulation runs against one node's view of state at one slot. It tells the user what would happen now, not what will happen at landing. That gap is exactly the slippage bound in section 2.

**Jupiter Prediction `POST /orders` transaction.**

- sourced (research/13 context): `POST /orders` returns an unsigned transaction. Beta, API key, $5 minimum, US and South Korea blocked.
- inferred: simulate the returned transaction the same way (decode it, set `sigVerify: false`). The result shows the user's deposit and fees leaving the wallet. The position itself is created when keepers fill the order on Polymarket or Kalshi, so the fill price and size are not in the simulation. The UI must label the preview as "deposit only" and take the expected fill from the Jupiter response fields, not the simulation.
- Not verified: the transaction version Jupiter returns, any slippage parameter on `/orders`, and whether an order response includes an expected fill price (Unverified).

## 2. MEV threats for a small AMM trade

- sourced (via solana.com best-practices page, Context7 mirror): sandwiching on Solana happens through Jito bundles, a bundle of `[front-run, victim, back-run]` executed atomically in order. The page names tight slippage as the primary defense and lists priority fees, tips and compute-unit optimization as supporting measures.
- sourced: Jito's don't-front protection. Add a read-only, non-signer account whose pubkey starts with `jitodontfront` to the transaction. Jito then forces the transaction to bundle index 0, so a bundle cannot place a front-run ahead of it. Submit through the block engine (`mainnet.block-engine.jito.wtf`, `/api/v1/transactions` or `/api/v1/bundles`); the page lists 8 tip accounts.
- sourced (skill, security.md): by default a signed transaction goes to an RPC node before the leader, a mempool-like vantage point. A malicious RPC can observe, delay or sandwich it without touching the signature. Use trusted RPCs and strong SWQoS nodes. As a program author, assume any instruction can be front-run and limit the user's downside with slippage bounds and pinned terms.
- sourced (skill, security.md): do not gate value-bearing state transitions on slot or epoch boundaries; an attacker with Jito bundles or leader access can exploit the window. Relevant if market close or resolution is time-gated (inferred link to our resolution design).
- inferred, small trades: sandwiching costs the attacker fees and a tip, so it is only profitable when the victim's tolerated slippage times size exceeds that cost. A small trade with a tight bound is a poor target. The risk is highest when the bound is loose (a default 5 percent, say) on a thin market.
- Not found on the fetched page: any statement about the "end of the public mempool" (Solana has no public mempool; transactions go to RPC and then the leader via TPU or QUIC). Do not cite this as sourced.

## 3. Mitigations

Program (inferred from the above, consistent with security.md):

- Take `min_shares_out` (buy) or `min_collateral_out` (sell) as an instruction argument and fail the transaction if the result is worse. Never compute the bound on chain from live pool state.
- Cap trade size as a share of pool liquidity so a single trade or sandwich cannot move the price past a set limit.
- Avoid boundary-timed logic; make price, fee and resolution transitions independent of who lands first in a slot.

Frontend:

- Default slippage tight (for example 0.5 to 1 percent), derived from the simulated price impact rather than a fixed large default. Show the bound in the confirm step.
- Send through a trusted RPC with SWQoS, not an arbitrary public endpoint.
- Optionally append a `jitodontfront` account and submit via the Jito block engine for larger trades. Whether a Jupiter-built transaction can have this account added without invalidating the signed message is Unverified; for our own program we build the message, so we can include it before signing.
- Add a priority fee via the client's transaction config; v1 transactions carry the budget in `message.config`, not ComputeBudget instructions (skill).
- Always simulate first and refuse to sign on `err`.

## 4. Websocket subscriptions and React hooks for live data

- sourced (Context7 mirror of /docs/rpc/websocket): `accountSubscribe` supports `commitment` (default `finalized`), encodings and `dataSlice`. `programSubscribe` supports up to 4 filters (`memcmp`, `dataSize`). `logsSubscribe` `mentions` takes exactly one address. `signatureSubscribe` ends after the terminal notification. `blockSubscribe` is unstable, needs validator flags, rejects `processed`, and needs `maxSupportedTransactionVersion: 1` to keep working on v1 slots. `slotsUpdatesSubscribe` is unstable.
- sourced (Kit): `createSolanaRpcSubscriptions` exposes `accountNotifications(...)`, consumed with `.subscribe({ abortSignal })` as an async iterable.
- sourced (skill, kit/react.md): `useTrackedData` / `useTrackedDataSWR` / `useTrackedDataQuery` fire the initial RPC read and the subscription together and slot-dedupe them, so stale arrivals never regress the shown value. The spec must be memoized; pass `null` to disable. `useSubscription` returns `{ data, error, reconnect, status }`. The SWR adapters share one connection per key.
- inferred, fit for this product:
  - Position and balance for the active market: `useTrackedDataSWR` on the user's position token account and the market account with `commitment: 'confirmed'`.
  - Price: derive it client-side from the market account's pool state each time the account changes, rather than subscribing to logs. Logs are spoofable and lossy.
  - A screen with many markets: one subscription per market account does not scale and multiplies against provider limits. Prefer one `programNotifications` on our program with a `dataSize` or discriminator `memcmp` filter (up to 4 filters), a `getMultipleAccounts` poll for the visible rows, and a per-market subscription only for the open market. `logsSubscribe` `mentions` is one address, so it is suited to one program, not one per market.
  - Reconnect handling: use the hook's `reconnect` and `status`, and re-seed from RPC after a gap.
- Not verified: provider-specific caps on concurrent connections, subscriptions per connection, and idle timeouts (Unverified).

## 5. `@solana/react-hooks` versus the research/12 stack

- sourced (skill, frontend.md): "Do not use `@solana/client` / `@solana/react-hooks` (framework-kit) for new work — that stack is stale; the maintained path is Kit plugins + `@solana/react`." Migration: framework-kit hooks map to the `@solana/kit-plugin-wallet/react` hooks or `client.wallet` state.
- sourced (Context7 mirror of solana.com): the `/docs/frontend/react-hooks` page says `@solana/react` publishes a Kit client through one provider, and "the browser wallet hooks live in `@solana/kit-plugin-wallet/react` and read the same provider — there is no separate wallet provider". Install line: `@solana/kit @solana/kit-plugin-rpc @solana/kit-plugin-wallet @solana/react`. The `/docs/frontend/web3-compat` page recommends migrating away from `@solana/client`, `@solana/react-hooks` and `@solana/web3-compat`.
- sourced: `useSignIn` and `useSignMessage` exist in both `@solana/react` (taking a `UiWalletAccount`) and `@solana/kit-plugin-wallet/react` (taking the client). Use the plugin versions; the older `@solana/react` wallet hooks are being superseded.
- Conclusion (inferred from the above): the page name "react-hooks" is just the docs path for the current stack. The research/12 choice (`@solana/kit-plugin-wallet` + `@solana/react`) is the same stack the docs now describe. No change. Keep the `supportedTransactionVersions.has(1)` gate from research/12's v1 decision.
- Context7 has no library entry for `@solana/react-hooks` itself; npm status was not checked (Unverified).

## Unverified

- The "end of the public mempool" claim: not on the fetched MEV page; do not cite.
- Jito details beyond the solana.com page: private RPC options, tip sizing, bundle landing rates, and whether `jitodontfront` works with transactions we do not build.
- Jupiter `POST /orders`: transaction version, any slippage parameter, expected fill price in the response, and how much of the fill a simulation can show.
- Provider websocket limits (connections, subscriptions, idle timeout) for the RPC vendor we pick.
- npm publication and deprecation status of `@solana/react-hooks` (taken from the solana-dev skill and docs page only).
- Exact Kit method names `programNotifications` and `logsNotifications` (only `accountNotifications` was seen in Kit docs; the others are inferred from the RPC method names).
- Direct fetches of the three solana.com pages failed with HTTP 429; content came through the Context7 mirror and may lag the live pages.
