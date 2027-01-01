# Two-host scheduling probe

This tests the first step of the [free Devnet plan](../free-devnet.md). Each host waits for 75 seconds and returns process measurements. There is no chain client, wallet, market, payer, real sampling or financial state. Never supply a signing key. Use a fresh database and disposable service credentials. The deadline and memory results apply only to this synthetic load.

## Local check

From this directory with Node 24 run `node --test probe.specification.mjs`. The tests use SQLite and loopback HTTP. For a separate test using Wrangler's local D1, work in a temporary copy of this directory. Use four terminals in the copy. In each terminal run the following first.

```sh
export HOST_A_TOKEN=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
export HOST_B_TOKEN=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
export OPERATOR_TOKEN=oooooooooooooooooooooooooooooooo
export ORIGIN=http://127.0.0.1:8787
export JOB=local-1
```

These predictable values are for isolated local testing only. Leave BIND_ADDRESS unset so the hosts listen only on loopback. Start one process per terminal.

```sh
# Terminal A
HOST_ID=a HOST_TOKEN="$HOST_A_TOKEN" PORT=41861 node host.mjs
# Terminal B
HOST_ID=b HOST_TOKEN="$HOST_B_TOKEN" PORT=41862 node host.mjs
```

In terminal C use [Wrangler locally](https://developers.cloudflare.com/d1/best-practices/local-development/). The placeholder database ID is for local use.

```sh
cat > .dev.vars <<VARS
OPERATOR_TOKEN=$OPERATOR_TOKEN
HOST_A_TOKEN=$HOST_A_TOKEN
HOST_B_TOKEN=$HOST_B_TOKEN
HOST_A_URL=http://127.0.0.1:41861
HOST_B_URL=http://127.0.0.1:41862
VARS
npx wrangler@4.177.0 d1 execute DB --local --file schema.sql
npx wrangler@4.177.0 dev --local --test-scheduled --port 8787
```

In terminal D set the same local variables and use the client below to submit once. Local Cron requires [explicit ticks](https://developers.cloudflare.com/workers/runtime-apis/handlers/scheduled/). Run this separate driver after the submission command has exited. Stop B during the second request and restart it with its original command. The driver allows requests to overlap. For an uninterrupted run skip the restart.

```sh
for tick in 1 2 3 4 5 6; do
  curl -fsS http://127.0.0.1:8787/__scheduled &
  sleep 60
done
wait
```

Read the job after the driver finishes. Give a subsequent run a fresh JOB. Stop the three processes after collecting results.

## Hosted run for the operator

Check workspace usage, available free capacity and overage settings first. Stop if billing is possible. Use a separate project. Keep the existing rehearsal stack running independently.

1. Use [Render's Blueprint](https://render.com/docs/blueprint-spec) with the path `deploy/rehearsal/probe/render.yaml` on a revision containing the probe. Review the preview for exactly two Free web services and no paid resources. Set a distinct random HOST_TOKEN on each host. Use independent 32-byte random values encoded as hex for A, B and the operator. Keep the operator credential off both hosts.
2. Create an empty D1 database named flashstep-probe. Copy wrangler.toml to wrangler.live.toml beside it, replace the placeholder database ID in the copy and confirm the Worker name is unused. Apply schema.sql to that database. Configure the Worker with secrets HOST_A_TOKEN and HOST_B_TOKEN matching the respective hosts, plus OPERATOR_TOKEN. Set HOST_A_URL and HOST_B_URL to the two exact HTTPS origins without trailing slashes. Keep credentials out of files tracked by Git, shell history and logs.
3. Publish the Worker from the live configuration with its DB binding and one minute Cron Trigger. Check the trigger is active and the configuration loads. Use the workers.dev origin. Allow both hosts to sleep without polling them. Check their sleep state in Render before submission.
4. In a fresh shell set ORIGIN to the Worker origin, JOB to a unique identifier and load OPERATOR_TOKEN securely. Submit once. Close the client and turn off the laptop. Return after several minutes and read the result. Repeat with a new ID and restart one service during a request from a separate operator session. Keep all other service settings unchanged.

## Client

Use a unique ID of 1–64 letters, digits, underscores or hyphens. The operator token goes to the trusted Worker only. The commands use a pipe to keep the token out of curl's arguments. Do not enable shell tracing.

```sh
printf 'Authorization: Bearer %s\n' "$OPERATOR_TOKEN" | curl -fsS -H @- -X POST "$ORIGIN/jobs/$JOB"
```

After disconnecting, restore those variables and fetch the same ID.

```sh
printf 'Authorization: Bearer %s\n' "$OPERATOR_TOKEN" | curl -fsS -H @- "$ORIGIN/jobs/$JOB"
```

Submission returns HTTP 202. A repeated ID returns its current state. A different ID while work is pending returns 409. A read returns 200. Only the scheduled handler dispatches work. The three rounds are due immediately, after one minute and after two minutes. Each tick can start one due round per host. A lost Worker invocation leaves a three-minute lease. Failed requests are retried up to three attempts total per task. A failed job requires investigation and a fresh ID.

## Evidence to retain

- Save the job ID, UTC submission and completion times, cold state, restart time and final JSON. Require complete with six matched reports. Confirm no extra host requests after completion, including after resubmitting the same ID.
- Compare elapsed_ms with report.work_ms for successful requests. The difference includes network and scheduling overhead. Record cold starts from Render logs too. Check concurrent exceeds one on overlapping work, boot changes across a restart and attempts increases for interrupted work. A request lost before its first report may require logs to identify the old boot.
- Record rss_bytes and cpu_us. RSS is a snapshot. CPU is process-wide and overlapping measurements can count the same work twice. Collect actual peak memory and outbound traffic per service from Render. Record Worker CPU, errors, requests, D1 rows read and written, and account usage before and after. Compare against the [free limits](../free-devnet.md#cost-and-acceptance-gates).
- Stop if recovery fails, requests time out repeatedly, usage is unclear or any charge is possible. Disable the trigger, retire only these probe services and Worker, revoke disposable credentials and remove the dedicated database after retaining evidence. No production data needs restoring.

The host replay cache disappears on restart. D1 records accepted results and retries can repeat synthetic work. Never use this protocol to authorize payments. A successful run permits evaluating durable storage. It does not establish price accuracy, RPC capacity, safe payouts, timely settlement or claim availability.
