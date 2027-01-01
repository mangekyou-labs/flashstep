# Move the Devnet rehearsal to an always-on machine

The operator chose free services only on 1 January 2027. The domain is undecided. Keep the stateful stack on the laptop until a compatible host is available. No service has moved. This procedure keeps Account and Slate on Render. Both Crank processes can survive one process failing, but losing the machine takes down both and the heartbeat board.

## Free hosting decision

See the [proposed free Devnet design](free-devnet.md) for scheduled markets without an operator laptop.

Keep Account and Slate on the [existing Render Free Blueprint](render.yaml), using the provided service origins. There is no Redis dependency in the rehearsal services, so omit Upstash.

The current Compose stack needs an always-on machine. [Render Free](https://render.com/docs/free) sleeps after 15 minutes with no incoming traffic, loses local changes on restart and shares 750 instance hours per month across a workspace. Even one continuous 31-day service consumes 744 hours. An approved 15-minute market could lose its closing Reading if its last viewer leaves. Do not use synthetic traffic to keep a service awake.

[Cloudflare D1](https://developers.cloudflare.com/d1/platform/pricing/) provides SQL. It could store market jobs, pair inputs, Split and top-up records after a storage migration. Today the processes read and write files under /state. A migration needs atomic job updates, idempotent payment records, a read path for Kora and reconciliation of existing records before switching. Keep high-frequency heartbeats separate. Two hosts writing every three seconds would consume 57,600 writes per day before indexes against 100,000 free rows written per day.

[R2](https://developers.cloudflare.com/r2/pricing/) could store encrypted backup archives. It requires a [subscription](https://developers.cloudflare.com/r2/get-started/) and can bill beyond the free allowance. Leave it disabled with a strict zero-cost budget. Neither D1 nor R2 runs the Crank or the Kora process.

For a laptop-off rehearsal at zero additional hosting cost, use a separate existing always-on machine with persistent storage and reachable HTTPS. Until then, limit the laptop to supervised rehearsals with sleep disabled. Do not mark the reboot, offline, alert or claim checks complete. Moving to cloud-only free compute would require changing the continuous sampler and signer architecture and validating the timing again.

## Choose and prepare the machine

For comparison only, no paid option is approved. On 1 January 2027, [Lightsail Linux with IPv4](https://aws.amazon.com/lightsail/pricing/) listed 2 GB and 60 GB SSD at $12/month and [DigitalOcean Basic](https://www.digitalocean.com/pricing/droplets) listed 4 GiB and 80 GiB at $24/month. Existing always-on hardware avoids a new VM bill. Budget separately for DNS, backups, tax, traffic and RPC usage. The recorded lookback peak was 1.1 GiB. Build elsewhere or leave additional memory for builds.

1. Record the approved cost, host, release commit, previous image IDs, DNS targets, Preview alias and Render settings. Use a persistent disk, synchronized clock and Docker with Compose enabled at boot. Allow public TCP 80 and 443 to Caddy. Restrict administration to the operator. Keep port 3501 private.
2. Use the integrated release with RPC failover on both hosts and the board. Work in `deploy/rehearsal`. Use the same Compose project name throughout. Point streamer, heartbeat and kora under the chosen domain to the fixed IP. Set `DOMAIN`, `SITE_SCHEME=`, `HTTP_PORT=80` and `HTTPS_PORT=443` in .env. The local ports 8080 and 8443 need external forwarding if retained.
3. Transfer the existing env files over an authenticated encrypted connection into a private directory outside the build context. Set `ENV_DIR` to its absolute path, restrict files to the operator and never print rendered configuration. Keep one resolver identity and one Kora payer. Use Demo USDC and Devnet for every synthetic rehearsal RPC, including Readings. Use distinct host IDs, the same heartbeat secret and `CRANK_HEARTBEAT_URL=http://heartbeat:3300`. Give each host independent RPC capacity. Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID for both hosts. Obtain approval before sending test alerts.
4. Validate and build before downtime. Account builds the shared image even when Render serves Account. Keep the local Account and Slate containers stopped.

```sh
stack() { docker compose --profile crank --profile kora "$@"; }
stack config --quiet
stack build account kora-gateway
docker pull alpine:3
```

## Cut over without losing claims

Pause new markets and wait for pending submissions and top-ups to reconcile. Choose a window away from any Reading. Kora budgets live in memory and reset on restart. Record spending and wait out any active budget window or enforce the remaining allowance before resuming.

On the source, identify the actual shared volume before stopping. Save the entire volume, including jobs, pair inputs, Splits and top-ups. Keep the original intact. Use a private backup location outside the repository.

```sh
set -eu
umask 077
set -C
state_volume=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/state"}}{{.Name}}{{end}}{{end}}' "$(stack ps -q streamer)")
test -n "$state_volume"
stack stop streamer crank-host-a crank-host-b kora-gateway
active=$(docker ps -q --filter volume="$state_volume")
test -z "$active"
docker run --rm -v "$state_volume:/state:ro" alpine:3 tar -C /state -cf - . > "$HOME/flashstep-state.tar"
shasum -a 256 "$HOME/flashstep-state.tar"
```

Transfer the archive securely and compare its digest on the destination before restoring. Never run both gateways or both sets of Crank hosts. Keep the source stopped across reboots. Use a new backup name for each cutover. On the target, use the same stack function above, create the volume through Compose and restore only into an empty volume.

```sh
set -eu
stack create --no-build streamer
target_volume=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/state"}}{{.Name}}{{end}}{{end}}' "$(stack ps -aq streamer)")
test -n "$target_volume"
active=$(docker ps -q --filter volume="$target_volume")
test -z "$active"
docker run --rm -i -v "$target_volume:/state" alpine:3 sh -ec 'test -z "$(ls -A /state)" && tar -C /state -xf -' < "$HOME/flashstep-state.tar"
stack up -d --no-build proxy heartbeat streamer crank-host-a crank-host-b kora-gateway
stack ps
```

Verify both current beats and one leader at `https://heartbeat.$DOMAIN/crank-status`, gateway health at `https://kora.$DOMAIN/health`, and the old markets in the Streamer. Update Render Account's STREAMER_URL and Preview's NEXT_PUBLIC_STREAMER_URL to the Streamer HTTPS origin. Set NEXT_PUBLIC_KORA_RPC to the gateway HTTPS origin. Rebuild Preview and move its alias once. Check allowed origins, old claims, and both /m/ and /s/ links on a phone.

## Prove recovery

With no markets active, reboot the host and verify all six services, TLS, both beats and the same jobs without manual startup. Compose uses unless-stopped. Stop one Crank, verify the other leads and confirm the operator receives the stale alert. Start the stopped Crank again and verify recovery. Use an independent uptime check for machine loss.

With the laptop off, run the [synthetic Streamer rehearsal](README.md#synthetic-streamer-devnet-rehearsals-only) for 15 minutes with approved Devnet transactions. Record the market ID, opening, seed, result and claim receipts. Count sampler 429s on each host over the full lookback and market. Require zero. A failover alone does not pass this test. If refused, adjust the affected RPC allocation and repeat. Record timestamps and public IDs only.

## Update and rollback

Build the next pinned release before changing running services. Retain the previous images and an encrypted backup. Repeat the pause, reconciliation, backup and startup checks. Update board and hosts together. Keep the state and Caddy volumes. Never use down -v.

If verification fails, pause writes and stop the destination writers and gateway first. If the target accepted writes, reconcile with chain history and transfer its latest consistent state into a new empty volume before rollback. Never replay a stale snapshot over new claims or top-ups. Confirm schema compatibility before starting the previous release. Restore DNS, Render settings and Preview alias, verify old markets and both beats, then resume. Keep only one active gateway throughout.
