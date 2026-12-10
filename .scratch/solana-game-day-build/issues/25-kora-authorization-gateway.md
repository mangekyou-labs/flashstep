# 25: Kora authorization gateway for Phase 1 Stream sponsorship

**Source:** [the spec](../../memecoin-game-day/spec.md), [Ticket 17 preflight step 3](17-demo-rehearsal.md#rehearsal-preflight).

**Blocked by:** None (can start immediately)

**Status:** resolved

**Assignee:** MrSufferer

**Skills:** `solana-dev` (Kora operator config, v0 message decoding, Devnet). Use Context7 or the pinned Kora source for Kora API facts.

**What to build:** the browser-facing HTTPS gateway that `NEXT_PUBLIC_KORA_RPC` points at, in a new Flashstep package `packages/kora-gateway`, plus a Devnet `kora.toml` and a container image for gateway and Kora together. Today no such gateway exists. The browser client is `koraStreamSponsor` in `packages/predict-client/src/sponsor.ts`. It calls only `getPayerSigner` and sign-only `signTransaction` with `sig_verify: false`. The gateway rules are in the [Game Day README sponsorship section](../../../packages/game-day/README.md#sponsorship-gateway). Follow them exactly: forward to a private Kora (API key server-side), CORS scoped to configured origins, `signer_key` pinning, Trader signature verified, exact Predict buy/sell/claim shapes for a current Stream market, canonical Trader ATAs, bounded compute budget, exactly two signers, no lookup tables, per-wallet and demo-wide budgets. Reuse `@flashstep/predict-client` instruction builders and discriminators, and the shape-checking style of `vetOpening` in `crank-service/src/kora.ts`. Current Stream markets come from the Streamer service catalog or the shared jobs file. Pick one, and document it. A separate, narrowly scoped Memo allowance for `/dev/privy-check` must be off by default.

- [ ] Unit tests cover each refusal and the allowed buy, sell and claim built by the real Game Day transaction builders
- [ ] `kora.toml` follows the README: free pricing, `max_signatures = 2`, no durable nonces or paid tokens, the listed program allowlist, System `allow_create_account` only, and bounded `max_allowed_lamports`
- [ ] Local smoke against a real Kora binary on Devnet or Surfpool: `getPayerSigner` returns the payer and a disallowed transaction is refused before Kora signs
- [ ] README documents every env var, the port (8090), and how to run it. No secrets committed

## Resolution

Merged to Flashstep `integration/solana-game-day` at `0c5bba7` as `packages/kora-gateway`. The gateway serves only `getPayerSigner` and sign-only `signTransaction` (`sig_verify: false`), pins the payer and keeps the Kora API key server-side. It rebuilds each buy, sell or claim with the real predict-client builders and requires byte-identical messages. That enforces instruction order, two signers, no lookup tables, canonical Trader ATAs paid by the payer, the compute bound and the Trader signature. Current Stream markets come from the shared jobs file (`JOBS_FILE`) and are confirmed on chain against `DEMO_MINT` and `MARKET_AUTHORITIES`. Budgets are per wallet and demo-wide, held in memory on one instance. The Privy Memo allowance is off unless `ALLOW_PRIVY_MEMO=1`. `config/kora.toml` passes `kora config validate` on v2.0.5. One image runs the gateway and Kora. 54 unit tests pass. A Surfpool smoke with real Kora v2.0.5 showed payer discovery, a refusal before Kora signs, an ATA-create allowance, a refused payer transfer, and the gated Memo. A real buy, sell or claim through Kora waits for a live Stream market in Ticket 17. Trader eligibility beyond signature and budgets is not checked.
