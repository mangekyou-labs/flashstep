# 26: Deployable rehearsal stack

**Source:** [Ticket 17 preflight](17-demo-rehearsal.md#rehearsal-preflight).

**Blocked by:** None (can start immediately; wire in `packages/kora-gateway` from ticket 25 by name, port 8090, `packages/kora-gateway/Dockerfile`)

**Status:** resolved

**Assignee:** MrSufferer

**Skills:** `solana-dev` for RPC and keypair handling.

**What to build:** a host-agnostic way to run the rehearsal backend from Flashstep's existing entry points, with no backend rewrite. The scope is Account (`account-service` `start`), Slate (`slate-service` `start`), Streamer (`crank-service` `streamer:start`), two Crank hosts (`host:start`) and the Kora gateway. Add a Dockerfile per service or one shared workspace image, plus a `deploy/rehearsal/compose.yaml`. Give the Crank hosts and the Streamer durable shared volumes for the jobs file, `PAIR_DIR`, `STREAM_SPLITS_DIR`, `TOPUP_DIR` and `PAIR_INPUTS_DIR`. Put Account's DB on its own volume. Front everything with a reverse proxy for one stable origin per service. Account sets `SameSite=Lax` cookies with `COOKIE_DOMAIN`, so the app and Account must share a registrable domain. `*.vercel.app` is a public suffix and doesn't count. Document that constraint and the per-host routing. Add `deploy/rehearsal/.env.example` files listing every variable each service reads, split by owner (operator secret, deployment output, public). Add a smoke script that starts the stack locally with Devnet values and checks each service's health and CORS for a given origin.

**Hosting decision (2026-12-10):** target Render's free tier with a `render.yaml` Blueprint for Account, Slate, Streamer and the Kora gateway. Each runs as a Docker web service with a health check path. Free web services sleep when idle and have no disks or background workers. Run the two Crank hosts as Render workers with a persistent disk and mark them paid-plan-only, or run them through compose on the operator's machine. The Streamer reads the Crank's shared state, so document where that state lives in each option. The rehearsal skips Account's sign-in cookie, so the shared registrable domain is documented but not required.

- [ ] `render.yaml` validates and lists every env var as `sync: false` (secret) or a literal (public)
- [ ] `docker compose up` brings Account, Slate, Streamer and the gateway up locally and the smoke script passes, with Crank hosts startable when Readings config is present
- [ ] Crank and Streamer state survives a container restart
- [ ] No secrets, `.env` files or swap files in images, the build context or commits (add a `.dockerignore`)
- [ ] A short runbook in `deploy/rehearsal/README.md` maps each env var to the [Game Day env example](../../../packages/game-day/.env.example)

## Resolution

Merged to Flashstep `integration/solana-game-day` at `6faae79` under `deploy/rehearsal`. It adds one shared Node 24 image, a `compose.yaml` with `crank` and `kora` profiles, a Caddy proxy that gives each service an origin under `$DOMAIN`, per-owner env examples, `render.yaml`, a README and a smoke script. Account gained `GET /health`. `packages/game-day/.env.example` is now tracked with mint `8m8V…` and faucet `https://pm-amm.xyz`. Render free hosts only Account and Slate. The Streamer, heartbeat board, both Crank hosts and the Kora gateway share the jobs file and state, so they run under compose on the operator machine behind HTTPS. A paid single-service Render option was rejected because it needs a supervisor and collapses Crank failover. `node smoke.ts --crank --kora` passed on public Devnet with throwaway keys: health and CORS for every service, gateway payer discovery, both Crank hosts on the heartbeat board, and volume survival across a restart. 19 deploy tests and 42 Account tests pass. `render.yaml` was checked structurally but never applied on Render. Privy sign-in, a funded Kora payer and live Readings are untested.
