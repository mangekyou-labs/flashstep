# Kora authorization gateway

The browser-facing HTTPS endpoint that `NEXT_PUBLIC_KORA_RPC` points at for Phase 1 Stream sponsorship. It sits in front of a private Kora v2.0.5 and signs nothing it has not vetted. The browser client is `koraStreamSponsor` in `packages/predict-client/src/sponsor.ts`, which calls only `getPayerSigner` and sign-only `signTransaction` with `sig_verify: false`. The rules come from the [Game Day sponsorship section](../game-day/README.md#sponsorship-gateway).

Port **8090** (override with `PORT`; hosts such as Render set it). `GET /health` answers `{"ok":true}` without touching Kora.

## What it enforces

- JSON-RPC `getPayerSigner` and `signTransaction` only. Every other Kora method, and batches, are refused. The Kora API key stays here, on the server.
- CORS and the `Origin` check are scoped to `ALLOWED_ORIGINS`. A request from another origin gets 403.
- `signer_key` must equal the payer Kora returned at discovery. The payer is pinned (to `KORA_PAYER` if set, else to the first payer Kora reports), and a different payer later is refused. Requests are forwarded to Kora as sign-only with `sig_verify: false`, with no automatic edits.
- `src/vet.ts` accepts a transaction only if it is byte-for-byte what the real `@flashstep/predict-client` builders produce for the Trader on a current Stream market: v0, no lookup tables, exactly two signers (the pinned payer first, the Trader second), the Trader's signature verified and the payer's absent, a compute unit limit up to `MAX_COMPUTE_UNITS`, then the Trader's three canonical token accounts (YES, NO, Demo USDC) created with the payer as rent payer, then exactly one Predict `swap` (buy or sell) or `claim_winnings`. The market must be current (see below), in the Demo USDC mint, and made by an authority in `MARKET_AUTHORITIES`. Buys and sells stop at the market's end or resolution, and a claim needs a resolved market. The swap's creator account is derived from the market's on-chain authority, so a wrong creator account fails the byte comparison.
- Budgets (`src/budget.ts`, in memory, sliding window of `BUDGET_WINDOW_SECS`): `WALLET_TXS` per Trader wallet, `DEMO_TXS` and `DEMO_LAMPORTS` across the demo. Each sponsored transaction is charged its worst case, two signatures plus three token account rents (6,127,840 lamports), because Kora checks payer outflow and network fees separately. A reservation is returned if Kora fails to sign. The state resets when the process restarts.
- The `/dev/privy-check` Memo allowance is **off by default**. With `ALLOW_PRIVY_MEMO=1` the gateway signs only the exact transaction `checkKoraCosign` builds (one Memo with the text `privy+kora check`, the Trader as read-only signer). Kora must also allow the Memo program, so add `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr` to `allowed_programs` in a copy of `config/kora.toml`.

## Current Stream markets

The source is the **shared jobs file** the Streamer service writes and both Crank hosts read (`crank-service/src/jobs-file.ts`), not the catalog HTTP API: it needs no network hop, no Streamer URL and no auth, and it is already the Crank's source of truth. Mount or sync it at `JOBS_FILE`. A market is current when a non-fork job lists its Predict market id (an up-or-down `marketId`, or a pair's `lowId` and `highId`) and the job's `endPinnedAt` plus `CLAIM_GRACE_SECS` has not passed. The gateway derives the market PDA from the id and then reads the account from `DEVNET_RPC`: it must be owned by Predict, be a Market with that id, use `DEMO_MINT`, and have an authority listed in `MARKET_AUTHORITIES`. The authority list matters because Predict market ids are first come, first served on chain. Fork jobs (`fork: true`) belong to the fork program and are ignored.

## Environment

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `ALLOWED_ORIGINS` | yes | | Comma-separated exact browser origins, such as `https://game.example`. No wildcards. |
| `DEMO_MINT` | yes | | Demo USDC mint: the ATA and market collateral checks use it. Keep it in step with `allowed_tokens` in `kora.toml`. |
| `JOBS_FILE` | yes | | Path to the Streamer service's shared jobs JSON. A missing file means no current markets. |
| `MARKET_AUTHORITIES` | yes | | Comma-separated addresses allowed to be a Stream market's authority. |
| `KORA_API_KEY` | with Kora auth | | Sent to Kora as `x-api-key`. Never sent to browsers. |
| `KORA_URL` | no | `http://127.0.0.1:8080` | The private Kora JSON-RPC URL. |
| `KORA_PAYER` | no | pin on first discovery | The payer address Kora must report. |
| `DEVNET_RPC` | no | `https://api.devnet.solana.com` | Devnet RPC for reading Market accounts. |
| `PORT` | no | `8090` | Listen port. |
| `MAX_COMPUTE_UNITS` | no | `1400000` | Highest compute unit limit accepted. |
| `CLAIM_GRACE_SECS` | no | `86400` | How long after `endPinnedAt` a market stays eligible for claims. |
| `WALLET_TXS` | no | `20` | Sponsored transactions per Trader per window. |
| `DEMO_TXS` | no | `2000` | Sponsored transactions per window, demo-wide. |
| `DEMO_LAMPORTS` | no | `5000000000` | Worst-case lamports per window, demo-wide. |
| `BUDGET_WINDOW_SECS` | no | `3600` | Budget window. |
| `ALLOW_PRIVY_MEMO` | no | off | `1` or `true` allows the Privy check Memo. |

The container (below) also needs `KORA_PRIVATE_KEY` (the Devnet fee payer's secret, in whatever format Kora's memory signer reads, such as the JSON byte array), `KORA_API_KEY` and `RPC_URL` (the Devnet RPC Kora signs against). Never commit them. Fund the payer with Devnet SOL only.

## Run

Tests: `yarn workspace @flashstep/kora-gateway test` and `check-types`.

Locally, with a Kora you started yourself using `config/kora.toml` and `config/signers.toml` (`kora --config config/kora.toml rpc start --signers-config config/signers.toml`, with `KORA_PRIVATE_KEY`, `KORA_API_KEY` and `RPC_URL` set):

```sh
ALLOWED_ORIGINS=http://localhost:3100 DEMO_MINT=<mint> JOBS_FILE=/path/to/jobs.json \
  MARKET_AUTHORITIES=<keeper address> KORA_API_KEY=<key> \
  yarn workspace @flashstep/kora-gateway start
```

Container (gateway plus Kora in one image; only port 8090 is published, Kora listens on the container's loopback). Build from the repository root:

```sh
docker build -f packages/kora-gateway/Dockerfile -t flashstep-kora-gateway .
docker run -p 8090:8090 -e KORA_PRIVATE_KEY -e KORA_API_KEY -e RPC_URL -e ALLOWED_ORIGINS=... \
  -e DEMO_MINT=... -e JOBS_FILE=/data/jobs.json -e MARKET_AUTHORITIES=... -v jobs:/data flashstep-kora-gateway
```

On Render, create a Docker web service from this Dockerfile, set the variables above as secrets and environment, and use `/health` as the health check path. Point `NEXT_PUBLIC_KORA_RPC` at the service's HTTPS URL. The free tier sleeps and has no persistent disk, so the jobs file must be synced into the container.

## Local smoke against a real Kora

`test/gateway.kora.test.ts` runs the gateway against Kora v2.0.5 and a Surfpool fork of Devnet, and is skipped unless `KORA_SMOKE_URL` is set. No Devnet funds are spent: Surfpool airdrops to a throwaway payer key made in a temp directory.

```sh
# 1. a local network that forks Devnet (the Demo USDC mint must exist there)
NO_DNA=1 surfpool start --ci --no-tui --network devnet
# 2. a throwaway payer, funded on Surfpool
solana-keygen new --no-bip39-passphrase --silent -o "$TMP/payer.json"
solana airdrop 10 "$(solana-keygen pubkey "$TMP/payer.json")" -u http://127.0.0.1:8899
# 3. Kora from the pinned image: one with config/kora.toml, one with Memo added to allowed_programs
docker run -d -p 127.0.0.1:18080:8080 -v "$PWD/packages/kora-gateway/config:/c:ro" \
  -e KORA_PRIVATE_KEY="$(cat "$TMP/payer.json")" -e KORA_API_KEY=smoke-key -e RPC_URL=http://host.docker.internal:8899 \
  ghcr.io/solana-foundation/kora:v2.0.5 kora --config /c/kora.toml rpc start --signers-config /c/signers.toml --port 8080
# 4. the smoke
KORA_SMOKE_URL=http://127.0.0.1:18080 KORA_SMOKE_MEMO_URL=http://127.0.0.1:18081 KORA_SMOKE_API_KEY=smoke-key \
  KORA_SMOKE_RPC=http://127.0.0.1:8899 yarn workspace @flashstep/kora-gateway test:kora
```

It proves that `getPayerSigner` through the gateway returns Kora's payer; that a disallowed transaction is refused by the gateway before Kora signs; that the real `kora.toml` accepts a compute limit plus a Trader token account funded by the payer (the System `allow_create_account` path) and refuses a System transfer out of the payer; and that the Memo is signed only with `ALLOW_PRIVY_MEMO` on. A full buy, sell or claim needs a live Stream market and the Predict program, so it belongs to the rehearsal in Ticket 17.

Installing the binary instead of using the image: `cargo install kora-cli --version 2.0.5 --locked` (a large build).

## Not covered

Budgets are per process, so run one instance. There is no Trader eligibility check beyond the Trader's signature and the budgets: add one in front if the launch requires it.
