# Kora authorization gateway

The browser-facing HTTPS endpoint that `NEXT_PUBLIC_KORA_RPC` points at for Phase 1 Stream sponsorship. It sits in front of a private Kora v3.1.0 and signs nothing it has not vetted. The browser client is `koraStreamSponsor` in `packages/predict-client/src/sponsor.ts`, which calls only `getPayerSigner` and sign-only `signTransaction` with `sig_verify: false`. The rules come from the [Game Day sponsorship section](../game-day/README.md#sponsorship-gateway).

Port **8090** (override with `PORT`; hosts such as Render set it). `GET /health` answers `{"ok":true}` without touching Kora.

## What it enforces

- JSON-RPC `getPayerSigner` and `signTransaction` only, plus `getClaimTerms`, which the gateway answers itself (see [Rent a claim gives back](#rent-a-claim-gives-back)). Every other Kora method, and batches, are refused. The Kora API key stays here, on the server.
- CORS and the `Origin` check are scoped to `ALLOWED_ORIGINS`. A request from another origin gets 403.
- **Trader eligibility.** `getPayerSigner`, `signTransaction` and `getClaimTerms` all need `Authorization: Bearer <Privy identity token>`. The gateway verifies it offline (ES256, `iss` `privy.io`, `aud` `PRIVY_APP_ID`, not expired) against Privy's public verification key, `PRIVY_VERIFICATION_KEY`, so it holds no Privy app secret. The token's `linked_accounts` claim must list an embedded Solana wallet equal to the Trader signer of the transaction, or `signTransaction` is refused. Anything missing, malformed or unreadable fails closed with JSON-RPC error `-32001`. The browser sends the identity token, not the access token, because only the identity token carries the linked wallets (turn on identity tokens in the Privy dashboard).
- `signer_key` must equal `KORA_PAYER`, which is required. The gateway never adopts the first payer Kora reports, and `getPayerSigner` fails if Kora reports another. Requests are forwarded to Kora as sign-only with `sig_verify: false`, with no automatic edits.
- `src/vet.ts` accepts a transaction only if it is byte-for-byte what the real `@flashstep/predict-client` builders produce for the Trader on a current Stream market: v0, no lookup tables, exactly two signers (the pinned payer first, the Trader second), the Trader's signature verified and the payer's absent, a compute unit limit up to `MAX_COMPUTE_UNITS`, then the Trader's three canonical token accounts (YES, NO, Demo USDC) created with the payer as rent payer, then exactly one Predict `swap` (buy or sell), `claim_winnings` or `redeem_pair`. A claim differs in two ways: it creates only the outcome accounts that are missing, and it may end with one System transfer from the Trader to the payer, in the exact amount the gateway worked out. The market must be current (see below), in the Demo USDC mint, and made by an authority in `MARKET_AUTHORITIES`. Buys and sells stop at the market's end or resolution, and a claim needs a resolved market. A pair redemption needs an ended, unresolved market (after that, a claim pays everything), an amount above zero, and an amount no larger than the smaller of the Trader's YES and NO balances, which the gateway reads from `DEVNET_RPC`. If it cannot read them it refuses. The swap's creator account is derived from the market's on-chain authority, so a wrong creator account fails the byte comparison.
- Budgets (`src/budget.ts`, in memory, sliding window of `BUDGET_WINDOW_SECS`): `WALLET_TXS` per Trader wallet, `DEMO_TXS` and `DEMO_LAMPORTS` across the demo. Each sponsored transaction is charged its worst case, two signatures plus three token account rents (6,127,840 lamports), because Kora checks payer outflow and network fees separately. `WALLET_ATAS` caps the token accounts the sponsor creates per wallet in the window: the gateway counts only the Trader's token accounts that do not exist yet on Devnet (an RPC error counts them as missing). A reservation is returned if Kora fails to sign. The state resets when the process restarts.
- The `/dev/privy-check` Memo allowance is **off by default**. With `ALLOW_PRIVY_MEMO=1` the gateway signs only the exact transaction `checkKoraCosign` builds (one Memo with the text `privy+kora check`, the Trader as read-only signer). The container entrypoint renders `config/kora.toml.template` into Kora's `kora.toml` with `render-kora-config.sh`, and adds the Memo program (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`) to `allowed_programs` only when `ALLOW_PRIVY_MEMO` is `1` or `true`. The same script writes `allowed_tokens` from `DEMO_MINT`, so Kora and the gateway cannot disagree.

## Rent a claim gives back

The payer funds the Trader's YES and NO accounts on the first buy, and Predict's claim closes them to the Trader. So a sponsored claim ends with a System transfer of that rent back to the payer. The claim credits the Trader first, so a Trader with no SOL can pay it. `src/claim-terms.ts` works out the amount.

- **Who paid is read from the chain, not from a record.** The gateway finds the transaction that created each account. If its fee payer is `KORA_PAYER`, the amount is what that transaction added to the account, and never more than the account holds now. If the Trader paid, the rent is theirs. A record of our own would be wrong whenever a co-signed transaction never landed, would need a writable disk, and would miss accounts opened before it existed.
- **When the history does not say, the rent stays with the Trader,** and the gateway logs `{"rent":"payer unknown", ...}`. That covers an RPC error, a transaction the RPC no longer has, and a creation further back than 1,000 transactions. Burying one market's accounts that deep costs more in network fees than the rent.
- **A Trader without SOL cannot be left with less than a wallet's rent minimum,** because the network then fails the claim. Anyone can cause that by sending a lamport to an outcome account, so the refund is then reduced to leave the Trader that minimum.
- **A claim creates only missing outcome accounts.** If neither exists there is nothing to claim. Creating both every time would let a Trader send a claim twice and keep the rent of the new accounts.
- The browser asks for the terms with `getClaimTerms` (`{trader, market}` in, `{missing, refund_lamports}` out), so the browser and the gateway cannot disagree. It needs the Trader's own wallet and a resolved Stream market. An answer is kept for 120 s. After that the gateway looks up only transactions it has not read yet.
- The browser refuses to ask for a signature if the simulation leaves the Trader with less SOL than before.

**Deploy the gateway and the app together.** An app from before this change builds a claim the new gateway refuses, and the new app needs `getClaimTerms`.

**What is still lost.** On Devnet on 2026-12-23 the two outcome accounts cost the payer 1,508,950 lamports (2 × 754,475) per Trader per market. By then it had paid for 4 of them on 2 markets: 2 claimed before this change and 2 still open. That rent stays locked if the position is lost, abandoned or sold without a claim: the app offers a claim only to a Trader with winning shares. A Trader can also close an empty account themselves, with their own SOL for the fee, and keep its rent.

## Current Stream markets

The source is the **shared jobs file** the Streamer service writes and both Crank hosts read (`crank-service/src/jobs-file.ts`), not the catalog HTTP API: it needs no network hop, no Streamer URL and no auth, and it is already the Crank's source of truth. Mount or sync it at `JOBS_FILE`. A market is current when a non-fork job lists its Predict market id (an up-or-down `marketId`, or a pair's `lowId` and `highId`). It stays current for good: Predict has no deadline for a claim or a pair redemption, so the gateway sets none, and the budgets above bound the cost. Buys and sells still stop at the market's end. Nothing removes jobs from the file, and nothing should: a market dropped from it can no longer be claimed or redeemed without SOL. The gateway derives the market PDA from the id and then reads the account from `DEVNET_RPC`: it must be owned by Predict, be a Market with that id, use `DEMO_MINT`, and have an authority listed in `MARKET_AUTHORITIES`. The authority list matters because Predict market ids are first come, first served on chain. Fork jobs (`fork: true`) belong to the fork program and are ignored.

## Environment

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `ALLOWED_ORIGINS` | yes | | Comma-separated exact browser origins, such as `https://game.example`. No wildcards. |
| `DEMO_MINT` | yes | | Demo USDC mint: the ATA and market collateral checks use it. The container also writes it into Kora's `allowed_tokens`. |
| `PRIVY_APP_ID` | yes | | The Privy app whose identity tokens are accepted. |
| `PRIVY_VERIFICATION_KEY` | yes | | Privy's ES256 public verification key for that app (PEM, `\n` allowed). Public. |
| `JOBS_FILE` | yes | | Path to the Streamer service's shared jobs JSON. A missing file means no current markets. |
| `MARKET_AUTHORITIES` | yes | | Comma-separated addresses allowed to be a Stream market's authority. |
| `KORA_API_KEY` | with Kora auth | | Sent to Kora as `x-api-key`. Never sent to browsers. |
| `KORA_URL` | no | `http://127.0.0.1:8080` | The private Kora JSON-RPC URL. |
| `KORA_PAYER` | yes | | The public address of the fee payer Kora signs with. The gateway refuses any other payer. |
| `DEVNET_RPC` | no | `https://api.devnet.solana.com` | Devnet RPC for reading Market accounts, balances and the transaction history behind `getClaimTerms`. |
| `PORT` | no | `8090` | Listen port. |
| `MAX_COMPUTE_UNITS` | no | `1400000` | Highest compute unit limit accepted. The default is `STREAM_TRADE_COMPUTE_UNITS`, the limit the real buy, sell, claim and pair redemption builders set. |
| `WALLET_TXS` | no | `20` | Sponsored transactions per Trader per window. |
| `WALLET_ATAS` | no | `10` | Token accounts the sponsor may create per Trader per window. |
| `DEMO_TXS` | no | `2000` | Sponsored transactions per window, demo-wide. |
| `DEMO_LAMPORTS` | no | `5000000000` | Worst-case lamports per window, demo-wide. |
| `BUDGET_WINDOW_SECS` | no | `3600` | Budget window. |
| `ALLOW_PRIVY_MEMO` | no | off | `1` or `true` allows the Privy check Memo. |

The container (below) also needs `KORA_PRIVATE_KEY` (the Devnet fee payer's secret, in whatever format Kora's memory signer reads, such as the JSON byte array), `KORA_API_KEY` and `RPC_URL` (the Devnet RPC Kora signs against). Never commit them. Fund the payer with Devnet SOL only.

## Run

Tests: `yarn workspace @flashstep/kora-gateway test` and `check-types`.

Locally, with a Kora you started yourself using a rendered config (`DEMO_MINT=<mint> ./render-kora-config.sh config/kora.toml.template /tmp/kora.toml`) and `config/signers.toml` (`kora --config /tmp/kora.toml rpc start --signers-config config/signers.toml`, with `KORA_PRIVATE_KEY`, `KORA_API_KEY` and `RPC_URL` set):

```sh
ALLOWED_ORIGINS=http://localhost:3100 DEMO_MINT=<mint> JOBS_FILE=/path/to/jobs.json \
  MARKET_AUTHORITIES=<keeper address> KORA_API_KEY=<key> KORA_PAYER=<payer address> \
  PRIVY_APP_ID=<app id> PRIVY_VERIFICATION_KEY=<pem> \
  yarn workspace @flashstep/kora-gateway start
```

Container (gateway plus Kora in one image; only port 8090 is published, Kora listens on the container's loopback). Build from the repository root:

```sh
docker build -f packages/kora-gateway/Dockerfile -t flashstep-kora-gateway .
docker run -p 8090:8090 -e KORA_PRIVATE_KEY -e KORA_API_KEY -e RPC_URL -e ALLOWED_ORIGINS=... \
  -e KORA_PAYER=... -e PRIVY_APP_ID=... -e PRIVY_VERIFICATION_KEY=... -e DEMO_MINT=... -e JOBS_FILE=/data/jobs.json -e MARKET_AUTHORITIES=... -v jobs:/data flashstep-kora-gateway
```

On Render, create a Docker web service from this Dockerfile, set the variables above as secrets and environment, and use `/health` as the health check path. Point `NEXT_PUBLIC_KORA_RPC` at the service's HTTPS URL. The free tier sleeps and has no persistent disk, so the jobs file must be synced into the container.

## Local smoke against a real Kora

`test/gateway.kora.test.ts` runs the gateway against Kora v3.1.0 and a Surfpool fork of Devnet, and is skipped unless `KORA_SMOKE_URL` is set. No Devnet funds are spent: Surfpool airdrops to a throwaway payer key made in a temp directory.

```sh
# 1. a local network that forks Devnet (the Demo USDC mint must exist there)
NO_DNA=1 surfpool start --ci --no-tui --network devnet
# 2. a throwaway payer, funded on Surfpool
solana-keygen new --no-bip39-passphrase --silent -o "$TMP/payer.json"
solana airdrop 10 "$(solana-keygen pubkey "$TMP/payer.json")" -u http://127.0.0.1:8899
# 3. Kora from the pinned image: one with the rendered config, one rendered with ALLOW_PRIVY_MEMO=1 (adds Memo to allowed_programs)
mkdir -p "$TMP/plain" "$TMP/memo" && cp packages/kora-gateway/config/signers.toml "$TMP/plain/" && cp packages/kora-gateway/config/signers.toml "$TMP/memo/"
DEMO_MINT=<mint> packages/kora-gateway/render-kora-config.sh packages/kora-gateway/config/kora.toml.template "$TMP/plain/kora.toml"
ALLOW_PRIVY_MEMO=1 DEMO_MINT=<mint> packages/kora-gateway/render-kora-config.sh packages/kora-gateway/config/kora.toml.template "$TMP/memo/kora.toml"
docker run -d -p 127.0.0.1:18080:8080 -v "$TMP/plain:/c:ro" \
  -e KORA_PRIVATE_KEY="$(cat "$TMP/payer.json")" -e KORA_API_KEY=smoke-key -e RPC_URL=http://host.docker.internal:8899 \
  ghcr.io/solana-foundation/kora:v3.1.0 kora --config /c/kora.toml rpc start --signers-config /c/signers.toml --port 8080
# 4. the smoke
KORA_SMOKE_URL=http://127.0.0.1:18080 KORA_SMOKE_MEMO_URL=http://127.0.0.1:18081 KORA_SMOKE_API_KEY=smoke-key \
  KORA_SMOKE_RPC=http://127.0.0.1:8899 yarn workspace @flashstep/kora-gateway test:kora
```

It proves that `getPayerSigner` through the gateway returns Kora's payer; that a disallowed transaction is refused by the gateway before Kora signs; that the rendered `kora.toml` accepts a compute limit plus a Trader token account funded by the payer (the System `allow_create_account` path) and refuses a System transfer out of the payer; and that the Memo is signed only with `ALLOW_PRIVY_MEMO` on. It also opens a market on the fork's real Predict program and has a zero-SOL Trader buy both sides, redeem the pairs three days after the end, and claim the rest once the market is resolved, giving the outcome account rent back, each signed by Kora through the gateway. That test sets balances and moves the fork's clock, so restart Surfpool before using it for anything else.

Installing the binary instead of using the image: `cargo install kora-cli --version 3.1.0 --locked` (a large build).

## Not covered

Budgets are per process, so run one instance. Eligibility is "a signed-in Privy user whose embedded wallet is the Trader". There is no per-user limit beyond the per-wallet budgets, and one Privy user with several embedded Solana wallets can use each.
