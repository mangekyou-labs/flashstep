# A laptop-off rehearsal on free services

Proposed for Ticket 30, 1 January 2027. This is a design for a scheduled 15-minute synthetic Up or down market on Devnet. Only the [no-signing probe](../../.scratch/solana-game-day-build/issues/30-always-on-crank-host.md#2027-01-02-hosted-probe) has run on hosted services. The Devnet market deployment remains open. Success means a Trader can close the browser, come back after the Cutoff and claim with the operator's laptop off. Free services cannot guarantee a deadline or continuous availability. Keep the [persistent host runbook](always-on.md) for an existing always-on machine.

## What runs where

| Component | Work | When it runs |
| --- | --- | --- |
| Account and Slate on Render Free | Existing sign-in, links and feed | On demand, as in [render.yaml](render.yaml) |
| Streamer on Render Free | Validate requests, plan jobs, serve market records | On demand. Keep the synthetic trigger on loopback. Use an authenticated operator job submitted through a separate restricted path, never a public port 3501. |
| Cloudflare Worker with D1 | Store jobs, coordinate the two hosts, persist sponsorship limits and dispatch outstanding work | On requests and a single once-per-minute Cron Trigger |
| Crank A and B on separate Render Free web services | Each runs a bounded job for an authenticated dispatch, samples both Readings and reports progress. Only the leader runs the keeper. | While work is due. Each has its own RPC allowance. Both share the same resolver identity. |
| One Render Free Kora gateway | Existing private Kora process and transaction policy. Fetch authorized jobs from the Worker. | On demand. Check availability before obtaining a fresh blockhash. |

Use provider HTTPS origins. No domain purchase, Upstash, R2 or paid background worker. The current Compose images alone do not implement this design. Replace the file stores and unbounded host entry point before moving traffic. Retain the existing user authorization, Devnet checks and Demo USDC labels. Keep all signing keys out of the Worker, D1, logs and browser. Use distinct service credentials with only the operations each role needs. Authenticate each request, bind it to its job and expiry, and reject replayed requests. Hosts load the canonical job themselves. Dispatch requests cannot specify transactions or recipients.

## One rehearsal

1. The operator reserves one rehearsal slot. Enforce a unique request ID and one active synthetic job per coin in D1. Before choosing the opening pin, ask both cold hosts to check their RPC clusters, signer availability, balances, clock and access to recent history. Require both ready with the same resolver. If readiness fails, release the reservation without creating a market.
2. Use [planJob](../../packages/crank-service/src/streamer-jobs.ts) only once ready. Persist the immutable plan and due work together. The opening pin is 120 seconds later. The operator may disconnect after publication. The next scheduled minute tick dispatches both hosts. Require two healthy hosts and a healthy leader before creation. If dispatch misses T−30, leave the job pending for review and refuse late creation. If the result of creating a market is ambiguous, reconcile its on-chain address before cancelling. Once created, never abandon the job.
3. For opening pin T, sample from T−30 to T, then from T+900 to T+930. Cutoff is T+900. Use the existing [Sampler](../../packages/crank-service/src/sampler.ts) and [keeper](../../packages/crank-service/src/keeper-jobs.ts). Keep the three-second coordination loop and 15-second stale threshold inside active work. Schedule real work in overlapping, bounded windows of up to five minutes, deduplicated by job, host and window. At minute boundaries the Worker dispatches only due work or recovery, never idle keepalives. Each new window resumes the same local job if healthy. Avoid switching a sampler during a lookback. Stop after completion. Measure request duration, memory and restart behaviour before accepting this model.
4. Both hosts sample. The leader creates, seeds and resolves. A stopped host leaves the other sampling. A stale or RPC-refused leader loses its lease. If both hosts disappear, the Worker redelivers outstanding work from D1. After a missed pin use Ticket 31's history recovery, never a current price substituted for a past one. Missing history leaves a visible pending job and an alert. Neither a cold start nor a one-minute scheduler ensures a timely Reading.
5. Confirm the result on chain and finish any Split top-ups before marking the job complete. Keep the market and claim authorization available after the hosts sleep. The Trader initiates a claim when ready. Retry a cold gateway before asking the wallet to sign. Verify old market links and claims after restart.

## Durable state and safe retries

Use the Worker as the only D1 writer. Migrate the following state before disabling local storage.

| State | Rule |
| --- | --- |
| Reservations, jobs, lookbacks, pair inputs and Split markers | Retain market IDs as strings. Store original pins, version and next due time. Index pending work by time. Preserve older markets, including pairs, even though the first test only opens one Up or down market. |
| Host health and leadership | Record server receipt time. Acquire or renew by conditional update with an increasing lease generation. Reject stale writers. Recover from a crashed host by reconciling pending actions before taking over. |
| Create, seed, settle and payout journal | Use a unique market, action and batch key. Save the intent and signed transaction identifier before broadcast. Reconcile finalized receipts, account state and expiry before replacement. A lease alone cannot prevent a previously submitted transaction landing. Stop on an ambiguous payout. |
| Split snapshots | Preserve the immutable holder snapshot, slot, batch size, amounts and completion flags used by [MarketKeeper](../../packages/crank-service/src/keeper.ts). Never reconstruct a partially paid snapshot from current balances. |
| Sponsorship | Reserve allowance atomically against the existing limits before signing. Deduplicate by message and retain reservations across restarts. Fail closed on unavailable storage. Never run a second payer budget. |

Pause new work for migration. Drain pending submissions, stop local writers and gateway, import a consistent snapshot, then compare IDs, pins, balances and journal entries before enabling cloud writers. For rollback, stop cloud writers and reconcile the newest state into an empty volume. Never restore an older snapshot over later payouts.

## Cost and acceptance gates

[Render Free](https://render.com/docs/free) sleeps after 15 idle minutes, cold starts take about a minute, and the workspace shares 750 instance hours each month. Render may suspend high outbound traffic. Confirm no billable overages are possible on the account before using it. Include existing services, retries, builds, outbound traffic and RPC capacity. An illustrative six-service session of 30 minutes plus 15 minutes idle costs 4.5 instance hours. One per day for 31 days uses 139.5 hours before unrelated traffic. This is a planning estimate, not a spending cap.

[Workers Free](https://developers.cloudflare.com/workers/platform/limits/) allows 100,000 requests per day and 10 ms CPU per invocation. The [Cron Trigger](https://developers.cloudflare.com/workers/configuration/cron-triggers/) runs 1,440 times per day. A 30-minute two-host session at one combined heartbeat and lease request per host every three seconds adds 1,200 requests. Keep slot sampling and transaction processing off the Worker. Measure actual CPU and retries.

[D1 Free](https://developers.cloudflare.com/d1/platform/pricing/) includes 5 million rows read and 100,000 rows written daily, and 5 GB total storage. At two row writes per heartbeat, budget 2,400 writes per session before indexes, jobs and payments. Measure actual rows charged. Reject new work when remaining capacity cannot cover recovery and existing claims. If quota, RPC or timing tests fail, keep rehearsals supervised or use existing always-on hardware. No automatic paid fallback.

## Implementation order and proof

1. First run the [no-signing probe](probe/README.md) with two cold Render services and a Worker. Dispatch a fake job after the browser closes. Measure cold starts, overlapping requests, per-service memory, outbound traffic, CPU, D1 rows and recovery after one service restarts. Stop here if the free tier cannot sustain the load.
2. Add durable stores and conditional leases behind the existing interfaces. Test simultaneous leaders, duplicate dispatches, a lost response after broadcast, expired transactions, a partial Split and a gateway restart. Require zero duplicate payouts and unchanged sponsorship limits.
3. With operator approval, run a labelled 15-minute Devnet market with the laptop off and no browser traffic. Capture both Readings, no sampler 429s, settlement, a subsequent sponsored claim and working /m/ and /s/ links. Repeat after stopping one host and confirm a stale alert reaches the operator. Restart both services and retry a claim from an older market. Verify usage and zero charges. Keep Ticket 30 open until the operator accepts the service-restart test in place of a machine reboot or the original host test is met.

## Local D1 rehearsal

Run from the repository root with Node 24 and workspace dependencies installed. This starts disposable local databases. It needs no cloud login, RPC endpoint or wallet.

```sh
tools=$(mktemp -d)
npm install --prefix "$tools" --no-save miniflare@5.20261217.1 esbuild@0.28.2
NODE_PATH="$tools/node_modules" node --test deploy/rehearsal/state.test.mjs
```

The [schema](state.sql) is for an empty rehearsal database. The [Crank store](../../packages/crank-service/src/d1-store.ts) and [budget](../../packages/kora-gateway/src/d1-budget.ts) run on the writer side. The test passes a local D1 binding to each adapter, restarts the emulator and reads back the saved plan. The default service configuration continues to use the original stores. Never run independent sponsorship budgets for one payer.

- Bind host identity and boot ID to an authenticated session. Use tick with a null generation to acquire, then renew with the returned generation. Stop leader work on a null response or error. Both hosts still sample. Use a separate dispatch window for recovery if a host dies during a five-minute window.
- Stage the signed identifier before broadcast. Only a successful first insert permits sending. Reconcile ambiguous sends against finalized chain data before calling confirm. Expiry alone never authorizes a replacement. The adapter trusts the caller to verify receipts. It cannot query chain state.
- The gateway hashes the vetted transaction message. The D1 budget holds a reservation through the full window even if Kora fails. Its message ID remains spent. An unavailable store blocks signing.
- The Sampler replay uses a virtual clock, ephemeral keys, simulated 400 ms slots and fake chain responses. At both pins the measured startup delays and a 60 s scheduler wait plus 12.615 s overhead allowed 75 of 75 slots. A 100 s start after planning left 50 slots. At 300 s with missing history the Reading stayed pending. The first replay caught a whole-second wake-up delay that skipped two slots. The Sampler now preserves fractional seconds while waiting.

## Local Worker and host rehearsal

The local test above bundles [the Worker](../../packages/crank-service/src/window-worker.ts) and runs its scheduled handler in Miniflare against two loopback [host adapters](../../packages/crank-service/src/window-host.ts). Each host has its own bearer token and fixed return path. D1 issues one session per host per four-minute window for synthetic 15-minute UpDown plans. An unclaimed session can be replaced after 60 seconds. Sessions expire after 290 seconds. New dispatch stops ten minutes after the closing pin. Unfinished jobs still require review.

The [runner](../../packages/crank-service/src/window-runner.ts) shares one sampling loop across overlapping requests on each host. Only a healthy leader can advance the keeper. The [sender](../../packages/crank-service/src/reconcile.ts) journals the signature before sending. Recovery checks finalized status and [market state or Split token deltas](../../packages/crank-service/src/receipt.ts). A missing response never authorizes another broadcast. Review expired or failed transactions manually.

The local takeover test used a simulated chain response. The overlap test used a virtual clock and a stand-in Sampler. Neither test proves live settlement. The new session table has only been exercised locally. No hosted schema was changed.

## Keeper and gateway integration

Keep the hosted probe paused. The following entry points are for an isolated rehearsal. No signing configuration is included in the probe.

- Bundle `packages/crank-service/src/window-worker.ts` from the repository root with the D1 binding `DB`. Use distinct host origins and secrets for `HOST_A_URL`, `HOST_B_URL`, `HOST_A_TOKEN`, `HOST_B_TOKEN` and a third secret for `GATEWAY_TOKEN`. Only the Worker holds the database binding.
- The separate `packages/crank-service/src/window-main.ts` entry point needs the existing Keychain and RPC configuration, `CRANK_HOST` (a or b), `PORT`, `HOST_TOKEN` and `REHEARSAL_ORIGIN`. Signing requires explicit `REHEARSAL_SIGNING=synthetic-devnet`. All configured RPCs must report Devnet. The Worker checks both hosts are healthy before creation and refuses late creation once the opening lookback begins. Allow one active synthetic market per resolver to prevent concurrent payouts competing for funds. The snapshot message limit is 96,000 bytes. A larger snapshot requires operator intervention.
- The gateway switches to shared state when configured with `REHEARSAL_ORIGIN` and `GATEWAY_TOKEN`. Use the same limits on both sides. The Worker binding `SPONSOR_LIMITS` is a JSON object with integer perWalletTxs, demoTxs, perWalletAtas and windowSecs, and a decimal string demoLamports. The Worker rejects a mismatch. Finished plans remain in the catalog. The gateway still verifies the program, authority, collateral and ID on chain.
- Never run two independent budgets on one payer. Stop the old gateway and wait a full budget window after the last local reservation before enabling D1 if previous reservations cannot be imported.

The local HTTP test drives the keeper on a virtual clock through creation, seed, a tie, and a lost payout response. A replacement host reconciles the same signature and closes the job. Later dispatch skips it, subsequent heartbeats signal completion and the gateway still lists it. Chain reads and submissions are simulated.

## Offline archive check

Set `REHEARSAL_STATE_COPY` to a consistent, offline copy of the old state directory and rerun the local D1 test command. [Archive check](archive.mjs) reads jobs.json, pair files, inputs, Split markers and snapshots into an ephemeral database. All imported jobs are inactive. It refuses pending wire files and incomplete payments. Preserve the originals. Review signed payout records against finalized chain history separately, including records left on disk after payment. This test checks storage fidelity only. It does not prove a claim, migrate a live database or establish that every market settled.

## Streamer intake and operator alerts

Set `REHEARSAL_ORIGIN` on the Streamer and share a distinct `STREAMER_TOKEN` with the Worker. Keep `SYNTHETIC_STREAMER=devnet`, `SYNTHETIC_STREAMER_RPC` and `STREAMER_ALLOWED_ORIGIN` configured. Use the loopback operator endpoint on `SYNTHETIC_STREAMER_PORT` (default 3501) for a 15-minute synthetic market. Shared mode reads the catalog and Split records through the Worker. Synthetic listings remain unverified.

Set a positive `REHEARSAL_MIN_LAMPORTS` on each host based on the expected fees. Each host checks Devnet, signer availability, RPC health, clock skew within ten seconds, SOL, 50 demo USDC for seed and a successful SOL/USD feed transaction within two minutes among the last five signatures. This does not establish full history recovery or cover all possible payouts. The Worker reserves the request for 100 seconds, allows 90 seconds for parallel host checks and issues a single-use publication grant valid for 20 seconds. Retry with a fresh request ID after failure.

Configure `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` on the Worker. Intake checks their presence. Confirm delivery separately. The minute tick checks for stale or unhealthy hosts and missing leadership after dispatch, unconfirmed creation at T−30 and unfinished settlement or Split payments more than 120 seconds after the closing pin. The 15-second heartbeat threshold is evaluated on each tick, so notification can take longer. D1 leases delivery for 45 seconds, retries failures on a subsequent tick and suppresses repeat alerts until observed recovery.

Local tests use simulated chain responses and a test notifier. Before live cutover, compare existing state with chain history, verify balances and provider limits, measure cold dispatch against T−30 and test operator delivery. The laptop-off settlement, claim, restart and Preview link checks remain open.
