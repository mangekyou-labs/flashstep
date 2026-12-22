# 28: Operator-only synthetic Streamer, service side

**Source:** [Ticket 17](17-demo-rehearsal.md), [the spec](../../memecoin-game-day/spec.md) (Streamer flow).

**Blocked by:** None (can start immediately)

**Status:** resolved

**Assignee:** MrSufferer

**Skills:** `solana-dev`, `mattpocock-skills:tdd`.

**Why:** the operator controls no public Stream and has no Streamer wallet, so nobody can open a Stream market in the Devnet rehearsal. The operator needs one labelled stand-in. It must never look like, or become, proof that anyone controls a Stream.

**What to build:** in `packages/crank-service`, a way for the operator to open an Up or down market (5 or 15 min) on a chosen coin with no Stream behind it. Everything after the opening uses the ordinary jobs file, Sampler, keeper, broadcast catalog and Kora gateway.

## Design

- **Off by default.** The Streamer service enables it only when `SYNTHETIC_STREAMER=devnet` exactly. Unset or empty is off. Any other value refuses to start. It also refuses to start with `STREAMER_MODE=fork` or without `SYNTHETIC_STREAMER_RPC`.
- **Devnet only, by genesis hash.** The full Devnet hash is `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`. Check `getGenesisHash` on `SYNTHETIC_STREAMER_RPC` before each opening. A different hash, an error or a timeout refuses the opening and writes no job. Never infer the cluster from a URL.
- **The Crank host checks again.** A host acts on a synthetic job only when the RPCs it would use (`CRANK_READ_RPC`, every `CRANK_SEND_RPCS`, `KEEPER_PREDICT_RPC`, `KEEPER_READINGS_RPC`) all answer with the Devnet hash. Otherwise it neither samples nor opens. A wrong hash is refused for good. A failed read is retried on the next pass while the opening is still possible, and must not hold up ordinary jobs.
- **Operator-only.** The trigger is a second HTTP listener bound to `127.0.0.1` inside the Streamer container, on `SYNTHETIC_STREAMER_PORT` (default 3501), which Caddy and compose do not publish. It starts only when the feature is on. The public listener on 3500 gains no route that opens, registers or verifies a synthetic Streamer. Refuse requests that carry an `Origin` header or a `Host` other than loopback, so a browser page cannot trigger it. The CLI `yarn workspace @flashstep/crank-service synthetic:open --mint <mint> --coin <ticker> --window 15` calls it, for use through `docker compose exec streamer`.
- **No URL, ever.** The input is exactly mint, ticker and window. Unknown fields, including any URL, Streamer or `verified`, are refused. Mint and ticker follow the register message's rules.
- **Separate from ownership records.** Synthetic openings never enter `StreamDesk`, and `StreamRecord`, `Platform`, `register`, `verify` and the allowlist do not change. The jobs file is the only record. The same process appends through `appendJob`, so writes stay serialized. The id is `synthetic-<mint>`, and the listing is derived from the jobs file, so it survives a restart.
- **Same limit as a Stream.** One Up or down at a time for each synthetic id. Two simultaneous requests cannot both win. No pairs.

## Contract with the browser (ticket 29)

- Job: `{ job, endPinnedAt, lookbacks, synthetic: true }`, with no `broadcast` and no `fork`. `readJobs` refuses a job that has `synthetic` with any other value, together with `broadcast`, `fork` or `plan`, with a pair, or with an id not starting `synthetic-`. It also refuses a `synthetic-` id without the marker.
- `GET /streams` entry, only while the feature is on: `{ id, synthetic: true, verified: false, ended: false, mint, coin, openMarkets, markets }`. It has no `streamer`, `platform`, `platformUrl` or `code`.
- `GET /streams` also has a top-level `syntheticMarkets: string[]`: the Predict market account of every synthetic job, sent even when the feature is off. The browser uses it to keep a rehearsal market from ever showing under a verified Stream on the same coin.
- `GET /broadcast/:id` and `GET /market/:marketId`: `{ id, synthetic: true, markets }`, also without those fields. These keep answering after the feature is turned off so a Trader can still see the result and claim.
- `GET /referral/:marketId` is 404 for a synthetic market. Nobody gets attribution.

## Acceptance

- [x] Off by default, and off means no loopback listener and no synthetic entry in `/streams`
- [x] Mainnet, testnet, an unknown hash, an RPC error and a timeout each open nothing, in the Streamer service and on the Crank host
- [x] No request can attach a URL, a wallet or `verified: true`, and `StreamDesk.verify` cannot verify a synthetic id
- [x] The public listener cannot open a synthetic market, and the trigger listens on loopback only
- [x] A synthetic job goes through the real keeper job path and is accepted by the Kora gateway catalog, covered by a test in `packages/kora-gateway`
- [x] Env examples, compose and `deploy/rehearsal/README.md` cover it, off by default, with the operator command
- [x] Crank, Kora gateway and rehearsal-deploy tests and type checks pass

## Resolution

Merged to local `integration/solana-game-day` at `b5840b3`, not pushed or deployed. The Streamer service has an opt-in loopback trigger (`synthetic:open`), a Devnet genesis check before each opening, and a second check of every RPC on each Crank host. After review, the keeper also names these markets `Rehearsal: $COIN Up in 15 min` on chain, so the label holds when the Streamer service is down or its data is stale.

Tests on the merged branch: crank-service 185, predict-client 59, kora-gateway 84, rehearsal-deploy 20 and offline Surfpool 6, with clean type checks.

Not exercised: the Docker image and `docker compose exec`, a running `host-main.ts`, and anything on real Devnet. [Ticket 17](17-demo-rehearsal.md) covers those. Deploy the Streamer, both Crank hosts and the app from the same build, because an older host skips the Devnet check. Setup is in the [rehearsal runbook](../../../deploy/rehearsal/README.md#synthetic-streamer-devnet-rehearsals-only).
