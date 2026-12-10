# The program and frontend stack on Solana

Researched 2026-11-16 for [ticket 12](../issues/12-the-program-and-frontend-stack-on-solana.md). Source tags: [P] primary (official docs, repo, package registry), [S] secondary (news, search summaries), [I] inferred. [Skill] means the claim comes from the repo's solana-dev skill (`.claude/skills/solana-dev/references/`), which I read but did not re-derive. No packages were installed and nothing was signed or sent. Fetched pages were treated as data.

## What the repo has today

- `packages/foundry/contracts/readings/`: `BasePoolReader.sol` (112 lines; first capture in a block wins and is stored in `s_readings[block.number]`; Uniswap v3 `observe()` geometric TWAP; `MIN_LOOKBACK = 4` for 2-second blocks; `PRICE_SCALE = 1e36`; no valid reading means the consumer refunds), `MarketCapReader.sol` (price x end-block supply, `Fixed` or `Checkpoints` supply mode), `TickMath.sol`, `IObservationPool.sol`. Uniswap-specific; none of it runs on Solana.
- `PredictionMarket.sol` (523 lines): one market per contract, YES/NO ERC-20s, `report()` by an oracle, an integral price curve (`_quoteIntegral`, `_lnRatioDp` artanh series in 256-bit math), 50 bps fee, owner-only liquidity and resolve.
- Tests: `PredictionMarket.t.sol` has 46 tests; `test/readings/` has 42 (unit, fuzz, one invariant file, one fork test, plus `MockBasePool.sol`).
- `packages/nextjs/app/prototype/market/` (1,262 lines in 10 files): the Kalshi-style UI. Imports are only React, `next/*`, `~~/components/prototype/PrototypeSwitcher` and `utils/integralQuote` (a TS port of the curve). It has no wagmi, RainbowKit or scaffold-hook imports, so the presentation is already wallet-free. Only the quote math and any future trade wiring are chain-bound.

## Version check against the skill's defaults

Registry data pulled with `npm view` and the crates.io API on 2026-11-16 [P].

| Item | Skill says | Registry says |
|---|---|---|
| `@solana/kit`, `@solana/react` | 8.3+ / 8+ | 8.6.0 (both) |
| `@solana/kit-plugin-wallet`, `-rpc`, `-litesvm` | 0.20+ | 0.23.0 (2026-10-30) |
| anchor-lang crate, `@anchor-lang/core` (TS) | 1.2.x, latest 1.2.1 | 1.2.2 (2026-11-14). `@coral-xyz/anchor` is stuck at 0.32.1 (2025-10), so the TS client is `@anchor-lang/core` |
| pinocchio | 0.11 (0.11.2) | 0.12.0 (2026-10-28) |
| `@solana/web3.js` | 3.0.0 | 3.2.1 (not needed for new work) |
| `@solana/surfpool` | n/a | 1.7.0 |
| LiteSVM | n/a | crate 0.18.2, npm `litesvm` 1.6.2 |
| `mollusk-svm` | n/a | 0.17.1 |
| `trident-fuzz` | n/a | 0.12.0, last published 2026-05-14 |
| `@solana/keychain-kit-plugin` | 2.0.0 | 2.0.0 (2026-10-01) |
| `yellowstone-grpc-client` (Rust) / `@triton-one/yellowstone-grpc` (TS) | 13.3.0 / 6.0.0 | 17.0.0 / 10.0.0. The skill's v1 pin notes are for old lines; re-check before using |
| Kora | stable, `kora-cli@2.2.0-beta.8` for beta | latest stable 2.0.5 (crates.io), betas up to 2.2.0-beta.8 (2026-07-29); `@solana/kora` SDK 0.2.1 (2026-08-05) peers `@solana/kit ^6.1.0` |

Transaction v1 (SIMD-0385) is live on mainnet: activated at epoch 1035 on 2026-09-15, max size 4,096 bytes [S: solanacompass.com news; skill matches].

## 1. Program: Anchor 1.2 versus Pinocchio

**Recommendation: Anchor 1.2.2.** Pinocchio buys compute units and binary size [Skill: programs/pinocchio.md]. Neither is the binding constraint here:

- A market that opens and settles every few minutes is bounded by account count and rent, not CU per call. Each market, each position and each Reading snapshot is an account. Anchor's IDL generation feeds the typed client (Codama `@codama/cli` 1.6.3 or `@anchor-lang/core`) and the frontend, which matters more for a complete product than saving CU. [I]
- Anchor 1.0+ makes Surfpool the `anchor test` runner [Skill: testing.md]. Anchor 1.2 also adds `LazyAccount` and zero-copy fixes that matter for many small accounts [Skill: compatibility-matrix.md].
- The one place CU may matter is the price curve. The Solidity `_lnRatioDp` runs a 41-term artanh series in 256-bit `mulDiv`. Solana has native u128 only (u256 needs a software big-int), so port it with fixed-point u128 and a bounded series, and measure CU with Mollusk's CU benchmarking [Skill: testing.md]. If it is too heavy, replace the curve before reaching for Pinocchio. [I] Keep Pinocchio as a later rewrite of `buy`/`sell`/`settle` only if measurement says so.

Put the pure math (price integral, tick/price conversion, market-cap multiply) in a plain Rust crate with no Solana dependencies. Then `cargo test`, proptest and cargo-fuzz run it natively and fast, the Anchor program imports it, and the frontend can reuse the same arithmetic through a TS port checked against it. [I]

### Account layout the Base design maps to

The mapping is a proposal [I]; the ground rules come from the skill's design-patterns file (global state with an operating-level enum, reserved padding, fixed-size fields first for `memcmp`, explicit state-machine enum, invariant functions, `subject_verb_object` instruction names, red-team permissionless cranks) [Skill: programs/design-patterns.md].

| Base concept | Solana account | Notes |
|---|---|---|
| Deployment config | `GlobalConfig` PDA with an `OperatingLevel` enum (normal, halted, withdraw-only) | Kill switch; fee bps; allowed collateral mint; allowed Templates |
| Stream (coin + pool binding) | `Stream` PDA seeded by (streamer, coin mint) | Holds the coin mint, the pool(s) the Readings read, the Streamer's key. Whether the pool can be read safely depends on [ticket 10](10-how-a-reading-works-on-solana.md) |
| Round / Stream market | `Market` PDA seeded by (stream, market index) | State enum `Open { deadline } -> Settling -> Settled { outcome } \| Refunded`. Template id, strike or threshold, open and close timestamps and slots, curve state (replaces YES/NO token reserves), vault bump |
| YES/NO ERC-20s | Per-trader `Position` PDA seeded by (market, trader), holding yes_shares and no_shares | Avoids creating two SPL mints per market every few minutes. Trade-off: positions are not transferable or composable as tokens [I] |
| Contract ETH balance | One collateral vault token account per market, authority a PDA (USDC recommended) | Skill: multi-vault isolates risk and parallelizes writes, at higher rent; a unified vault is a write-lock chokepoint. Many short markets favor per-market vaults, closed at settle |
| `BasePoolReader.s_readings[block]` | `Reading` PDA seeded by (stream, slot) | Slot-pinned. `init` fails if it exists, giving "first capture in a slot wins" for free. Slot is about 400 ms, so `MIN_LOOKBACK` and the lookback window are re-derived in slots or in unix time; unverified here |
| `MarketCapReader` | A pure function over a `Reading` and the mint's supply at the endpoint | Eligible-supply rules depend on ticket 10 |
| `report()` by oracle | Removed. Permissionless `public_settle_market` reads two `Reading` accounts | Matches "nobody reports". Refund path if either boundary Reading is missing, as in `BasePoolReader`'s doc comment |
| Trader's open positions | `Position` accounts found by `getProgramAccounts` with a `memcmp` on the trader pubkey | Put `trader` at a fixed offset right after the discriminator. This is the query behind the Game-day screen |

Rent: market, position and Reading accounts are rent-exempt deposits, reclaimable by closing after settle [Skill: concepts.md]. Close `Reading` and `Market` accounts after settle (crank incentive) and keep an indexer for history. [I]

### Tests that carry over

| Foundry test | Solana equivalent |
|---|---|
| `PredictionMarket.t.sol` (46 tests: buy/sell/redeem/liquidity/fees/round-trip) | Mollusk or LiteSVM instruction tests, one per error code. Skill: LiteSVM for in-process unit tests in Rust or TS, Mollusk as the single-instruction harness with CU benchmarking [Skill: testing.md] |
| Curve and tick-price fuzz (`BasePoolReader.fuzz.t.sol`, `MarketCapReader.fuzz.t.sol`, round-trip pricing, "reciprocal price check bounded by flooring loss") | proptest or `cargo-fuzz` on the pure math crate. These are the highest-value carry-overs: they have no Solana dependency. Mirror the independent-reference oracles |
| `BasePoolReader.invariant.t.sol` (captured Readings never change) | Trident (account-state aware, instruction-sequence fuzzing; `trident-fuzz` 0.12.0, last release 2026-05) or Crucible (LibAFL/LiteSVM) [Skill: testing.md]. Assert: a `Reading` account is write-once; vault balance >= outstanding claims after any sequence; settle is idempotent |
| `BasePoolReader.fork.t.sol` (real Base pool) | Surfpool mainnet fork with lazy account cloning, plus cheatcodes for time travel and account state, embedded via `@solana/surfpool/kit` [Skill: testing.md]. Time-dependent settle tests use the time-travel cheatcode instead of `vm.warp` |
| `MockBasePool.sol` | A mock pool account written with LiteSVM `set_account` or Surfpool cheatcodes |

Caveat: the pool-read tests depend on which pool program is read (ticket 10). The Uniswap-v3 observation oracle has no assumed equivalent on Solana pools; ticket 10 owns that.

## 2. Settling on time

Solana has no native scheduler; the design is a permissionless `settle` plus someone who calls it. Options:

- **Clockwork**: `clockwork-xyz/clockwork` is not archived but its last push is 2024-03-17 [P: GitHub API]. Treat as dead. (The 2023 shutdown announcement is from memory, unverified [I].)
- **TukTuk** (Helium): "permissionless crank service." A task queue holds tasks with a trigger (now or a timestamp) or cron jobs (the README example runs every minute); anyone runs a crank turner (`cargo install tuktuk-crank-turner`, config `rpc_url`, `key_path`, `min_crank_fee`) and earns a per-task SOL crank reward set by the queue creator (overridable per task); crankers pay their own transaction and priority fees. A queue needs at least 1 SOL as a refundable deposit, separate from the funding amount [P: github.com/helium/tuktuk README]. Repo is active (pushed 2026-11-03; `program-tuktuk` 0.2.13 released 2026-10-21; `tuktuk-program` crate 0.4.2 on 2026-10-15) [P]. Concerns:
  - tuktuk.fun states "Smart contracts currently being audited. Use at your own risk" [P], and I found no stated latency guarantee, cost per task, or mainnet program id (unverified).
  - Failure modes listed in the README: crank turners ignore tasks after retries run out; a buggy task may need a manual `task run`; tasks that can never succeed should be closed; underfunded cron jobs can be dropped from the queue; racing turners produce harmless `AccountNotInitialized` errors [P].
  - Whether anyone besides us runs crank turners on mainnet today, and at what `min_crank_fee`, is unverified. Assume we run our own turner at launch. [I]
- **Self-run crank bot**: a service holding a Keychain signer (`keychainSigner({ backend: 'aws-kms' ... })` from `@solana/keychain-kit-plugin` 2.0.0, with `await client.payer.isAvailable()` as a health check) that watches `Market` deadlines and calls `public_settle_market` [Skill: keychain.md]. Cost is only the transaction fee, plus priority fees at congestion, so a few thousand lamports per settle [I]. The hard part is liveness (restarts, retries, dead-man alert), as on NEAR.
- **Also make it public**: anyone, including the Trader's own UI, can call settle after the deadline; pay the caller a small tip from the market fee so third parties have a reason to crank [Skill: design-patterns "red-team cranks": check what a malicious cranker can do]. Since a Reading is pinned to the deadline slot, a late or malicious cranker cannot change the answer, but a late crank can be too late to capture a boundary Reading inside its lookback window; that case must refund, as in the Base design. Whether the crank also snapshots Readings is ticket 10's question.
- **Recommended**: own crank bot (Keychain signer) as primary, `public_settle_market` as a fallback in the UI, TukTuk as an optional second scheduler once its audit and mainnet status are confirmed.

## 3. Frontend

**Keep the UI, drop the wiring.** The prototype's presentation components import nothing wallet-bound, so they move as they are. What changes:

- Replace `utils/integralQuote` with a TS port of the new Solana curve (checked against the Rust crate's test vectors). [I]
- Replace `fixture.ts` with live data from the Solana client (section 5).
- Replace SE-2 hooks with a Kit client: per the skill, `createClient().use(walletSigner({ chain })).use(solanaRpc({ rpcUrl, transactionConfig }))` from `@solana/kit` 8.6.0, `@solana/kit-plugin-wallet` 0.23.0, `@solana/kit-plugin-rpc` 0.23.0, provided through `ClientProvider` from `@solana/react` 8.6.0; wallet hooks come from `@solana/kit-plugin-wallet/react` (`useConnect`, `useConnectedWallet`, `WalletReadyGate`); live account data uses `useTrackedDataSWR` (initial fetch plus subscription, slot-deduplicated). Not `@solana/client`/`react-hooks` and not `@solana/wallet-adapter-*` [Skill: frontend.md, kit/plugins.md]. Bootstrap from `create-solana-dapp`'s Kit template [Skill].

**Monorepo or move out:** keep it in this monorepo, as a new workspace package (for example `packages/web`) holding the moved prototype components and the Kit client, with the Anchor workspace beside `packages/foundry`. The existing `packages/nextjs` depends on wagmi, RainbowKit and a generated `deployedContracts.ts`, which AGENTS.md says is not hand-edited, and it has uncommitted changes on this branch; leaving it untouched keeps the Base work as prior art and avoids a half-migrated SE-2. [I] The `~~` alias and Tailwind setup are cheap to copy. Moving to a separate repo only pays off if the hackathon requires a clean repo; unverified.

**Transaction v1 and wallets:**

- The skill's default is `transactionConfig: { version: 1 }` and gating sends on `connected.supportedTransactionVersions.has(1)` (the set is the intersection across the wallet's signing features; wallets that predate versioned transactions report `Set(['legacy'])`) [Skill: frontend.md, transactions-v1.md].
- Real support is uneven [S: Solana Compass, GitHub issues, as of Oct to Nov 2026]: Backpack added v1 on 2026-10-02; Jupiter Wallet since 2026-09-28; Phantom 26.31.0 failed to sign v1 in a reported issue ([phantom-connect-sdk#407](https://github.com/phantom/phantom-connect-sdk/issues/407)) while newer third-party PRs say the extension now advertises it (unverified, check Phantom's docs); Solflare: no announcement found; Ledger's Solana app rejects v1 (app-solana#248); Gem Wallet cannot sign v1.
- A Trader's `buy`, `sell`, `redeem` and `settle` transactions are small, one program, few accounts, and fit in 1,232 bytes. **Recommend a `version: 0` client for the trade path**, and use v1 only for any later bundle that needs the space (for example multi-market batch redeem). This departs from the skill's "v1 by default" and is a judgment, not a verified requirement [I]. It also removes the wallet gate, and Kora does not take v1 (section 4).

## 4. Onboarding

- **Embedded or social-login wallets** (checked at the docs and registry level only):
  - Privy: `@privy-io/react-auth` 3.51.4 (2026-11-12). Docs list Solana embedded wallets in React, email and OAuth login, a Next.js getting-started recipe, a "standard wallets" recipe, and `@solana/kit` as an optional peer [P: docs.privy.io/llms.txt index]. Pricing and MAU limits not found (unverified).
  - Phantom Connect: `@phantom/react-sdk` and `@phantom/browser-sdk` 2.0.4 (2026-10-05); "embedded wallets and social login" for web and React Native [P: docs.phantom.com]. Whether it exposes Wallet Standard to `walletSigner()`, pricing and app registration are unverified.
  - Turnkey: `@turnkey/react-wallet-kit` 2.8.1 (2026-11-13); also a Keychain backend for server signing [P: npm; Skill: keychain.md].
  - None of these was shown working with `@solana/kit-plugin-wallet` 0.23.0. The integration test is: does the embedded wallet appear in `useWallets(client)` as a Wallet Standard wallet and sign a v0 transaction? Unverified.
- **Kora (sponsored fees)**: a Rust JSON-RPC paymaster that validates a user-signed transaction against policy, co-signs as fee payer and optionally broadcasts [Skill: kora.md]. Points against it for this build:
  - The skill's troubleshooting table says a v1 transaction sent to a released server is rejected ("Version rejected ... Build v0"); this matches the stable line (2.0.5) and the SDK `@solana/kora` 0.2.1 peering `@solana/kit ^6.1.0` against Kit 8.6.0. I could not read Kora's own docs (HTTP 429), so the v1 status is skill-derived and unverified. A `version: 0` trade path avoids it.
  - Running it means funding a fee payer in SOL, auth (API key or HMAC), and locking the policy to our program id (`allowed_programs`) [Skill: kora.md security checklist]; no browser bundle may carry the API key.
  - Because every sponsored transaction is ours, a small own fee-payer relay (our API receives the user-signed tx, checks it only calls our program, co-signs with a Keychain signer) is a simpler alternative to Kora. Judgment [I]; either choice leaves the Trader without SOL, but a Trader still needs collateral (USDC), so "no SOL" is only half of onboarding.
- Funding the Trader's collateral is out of this ticket (it belongs to the onboarding and legal tickets).

## 5. Live data

- **Free tier (Helius, as a representative)**: 1M credits a month, 10 requests/s on RPC, 2 req/s DAS and enhanced APIs; standard Solana websockets only; Enhanced WebSockets (`transactionSubscribe`) need Developer or higher; LaserStream gRPC mainnet needs Business or Professional (Developer gets devnet) [P: helius.dev/docs/billing/plans-and-rate-limits]. Other providers (Triton, QuickNode) and public-RPC websocket limits were not checked (unverified).
- **What the Game-day screen needs**: (a) a Trader's positions, (b) each market's curve state (price), (c) countdowns, (d) the coin's own price for context.
  - Countdowns need no stream: read `deadline` from the `Market` account once and run a local timer; the chain only confirms it with the `Clock` at settle. [I]
  - Positions and market prices live in our own program's accounts, so standard websockets suffice: `accountSubscribe` for open markets, `programSubscribe` with a `memcmp` on the trader pubkey for positions, wired with `useTrackedDataSWR` (one RPC read plus subscription, slot-deduplicated) [Skill: frontend.md]. This fits a free or low tier for a hackathon demo; production scale is unverified.
  - Streaming via Yellowstone/LaserStream (wire-compatible; LaserStream adds 48-hour replay, auto-reconnect with replay and failover [P: helius.dev/docs/laserstream]) is for a backend: an indexer or crank bot that watches settlement events, builds history and fans out to browsers over SSE. Browsers do not speak gRPC directly. The open-source Yellowstone server is maintained by Triton One; some features (deshred) are Triton-only [P: github.com/rpcpool/yellowstone-grpc]. The skill warns that Geyser/gRPC has no transaction-version gate: discriminate v1 by `Message.config` presence and use current client versions (17.0.0 Rust, 10.0.0 TS as of today) [Skill: transactions-v1.md].
  - The coin's own spot price for charts is ticket 10 and ticket 11's concern.
- **Recommended**: browser uses RPC websockets through the Kit client; keyed RPC (a paid tier before a public demo). Add an indexer only when the screen needs history that closed accounts no longer hold. [I]

## Recommended stack

- **Program**: Anchor 1.2.2, one program with `GlobalConfig`, `Stream`, `Market`, `Position`, `Reading` accounts; pure Rust math crate; per-market collateral vault (USDC); permissionless `public_settle_market` with a refund path; no `report()`.
- **Tests**: LiteSVM or Mollusk for instruction tests and CU, proptest/cargo-fuzz for the math, Trident for the write-once and solvency invariants, Surfpool mainnet fork for the pool read and time travel.
- **Crank**: own bot with a Keychain signer; settle callable by anyone; TukTuk as optional second scheduler pending audit and mainnet confirmation.
- **Frontend**: new workspace package from the Kit template: `@solana/kit` 8.6.0, `@solana/kit-plugin-wallet` / `-rpc` 0.23.0, `@solana/react` 8.6.0, SWR; prototype UI moved over; version 0 transactions on the trade path.
- **Onboarding**: an embedded-wallet provider (Privy or Phantom Connect, to be chosen by a spike) plus either Kora or a small own fee-payer relay; both on v0.
- **Live data**: RPC websockets in the browser; Yellowstone/LaserStream only in a backend if needed.
- **Survives from the repo**: the design and semantics of Reading, Round and settlement; test cases and fuzz properties as specs (and ported as math tests); the prototype UI components, `fixture.ts` shape and `types.ts`; the Next/React/Tailwind choices. **Does not survive**: all Solidity as running code, `PredictionMarket.sol`'s YES/NO ERC-20 tokens and owner-reports model, `deployedContracts.ts` and its Foundry-to-ABI step, wagmi, viem, RainbowKit and the scaffold hooks, `utils/integralQuote` as written (re-port to the new curve), Uniswap `observe()` and `TickMath` as code.

## Unverified

- Whether TukTuk has live mainnet crank turners, its audit status, per-task cost and timing granularity; the 2023 Clockwork shutdown (from memory).
- Kora v1 transaction support (skill says unsupported; Kora docs returned 429); Kora hosted providers.
- Whether Phantom (current extension) and Solflare sign v1; whether any embedded-wallet SDK works with `@solana/kit-plugin-wallet`; Privy, Phantom Connect and Turnkey pricing and free limits.
- Websocket subscription limits and paid-tier prices for Helius, Triton and others; free-tier gRPC.
- CU cost of the ported curve; slot-based lookback values for Readings (ticket 10).
- Hackathon repo-structure rules.

## Sources

- Repo files named above; `.claude/skills/solana-dev/references/` {compatibility-matrix, programs/anchor, programs/pinocchio, programs/design-patterns, frontend, kit/plugins, transactions-v1, testing, kora, keychain}.md.
- npm registry and crates.io API (version and date figures), pulled 2026-11-16.
- https://github.com/solana-foundation/anchor/releases (v1.2.2 latest, 2026-10-28 per page; crate 1.2.2 published 2026-11-14)
- https://github.com/helium/tuktuk and its README; https://www.tuktuk.fun; GitHub API for pushes and releases
- https://github.com/clockwork-xyz/clockwork (GitHub API: last push 2024-03-17)
- https://www.helius.dev/docs/billing/plans-and-rate-limits; https://www.helius.dev/docs/laserstream
- https://github.com/rpcpool/yellowstone-grpc
- https://github.com/solana-foundation/kora/releases (v2.0.5 stable; SDK 0.2.1)
- https://docs.privy.io/llms.txt; https://docs.phantom.com/
- [S] https://solanacompass.com (v1 activation, Backpack, Jupiter), https://github.com/phantom/phantom-connect-sdk/issues/407, https://github.com/LedgerHQ/app-solana/issues/248, https://github.com/gemwalletcom/wallet/issues/1266
