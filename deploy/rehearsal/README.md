# Rehearsal stack

Runs the Game Day backend from the existing entry points: Account, Slate, the Streamer console, the Crank heartbeat board, two Crank hosts and the Kora gateway (`packages/kora-gateway`, port 8090). There are two ways to host it. Both build the same image, `deploy/rehearsal/Dockerfile`.

| Where | What runs | State |
| --- | --- | --- |
| Render free tier (`render.yaml`) | Account, Slate, Streamer, heartbeat board, Kora gateway | None. Free services sleep when idle and have no disks, so Account's DB and the Streamer's jobs file reset on restart. |
| Compose on the operator's machine (`compose.yaml`) | Everything, with the Crank hosts under `--profile crank` | Named volumes `state` (Streamer and both Crank hosts) and `account-data` (Account) survive restarts. |

Run the Crank hosts and the Streamer together through compose. The Streamer writes the jobs file the hosts read, and it reads their pair, Split and top-up state. Render attaches a disk to one service only, so it cannot share that state. Render workers with disks would work for one host, but not for two hosts plus the Streamer. A sensible split is Account, Slate, heartbeat and the gateway on Render, and the `state` volume's services on your machine behind a tunnel or public host.

## Local run

```sh
cd deploy/rehearsal
cp env/stack.env.example .env
for f in account slate streamer heartbeat; do cp env/$f.env.example env/$f.env; done
# fill in the env files, then:
docker compose up -d --build                    # proxy, Account, Slate, Streamer, heartbeat
cp env/crank-host.env.example env/crank-host-a.env   # and -b: set CRANK_HOST, RPCs and the signer
docker compose --profile crank up -d            # both Crank hosts
docker compose --profile kora up -d --build     # the Kora gateway, once ticket 25 has landed
```

Smoke test: `yarn workspace @flashstep/rehearsal-deploy smoke -- --crank --origin https://app.example.com`. It builds the image, starts the stack with Devnet RPC and generated throwaway keys, checks each service's health and CORS (GET and preflight) for the origin, restarts the Streamer and Account to check their volumes, and with `--crank` waits for both hosts on the heartbeat board. It stops the stack unless you pass `--keep`. Add `--kora` once the gateway exists. Privy-dependent endpoints are not exercised. Unit tests: `yarn workspace @flashstep/rehearsal-deploy test`.

## Routing and domains

Caddy (`Caddyfile`) gives each service one origin: `account.$DOMAIN`, `slate.$DOMAIN`, `streamer.$DOMAIN`, `heartbeat.$DOMAIN`, `kora.$DOMAIN`. Point all five DNS names at the host, set `DOMAIN` and clear `SITE_SCHEME` in `.env`, and Caddy gets certificates. The phone needs HTTPS. On Render each service gets its own `*.onrender.com` origin, so there is no proxy.

Account sets `SameSite=Lax` cookies with `COOKIE_DOMAIN`, so the app and Account must share a registrable domain, for example `app.example.com` and `account.example.com` with `COOKIE_DOMAIN=example.com`. `*.vercel.app` and `*.onrender.com` are public suffixes and do not count. The rehearsal skips Account's sign-in cookie, so you can run without a shared domain. You need one for a working email sign-in.

Account and Slate read `cf-ipcountry` or `x-vercel-ip-country` for regions. The proxy drops client-sent copies. For the read-only region check, put Cloudflare in front and follow the note in `Caddyfile`.

## Env vars by owner

Each service has an example in `env/`, split under `# == operator secret ==`, `# == deployment output ==` and `# == public ==`. `test/env-examples.test.ts` fails when a service reads a variable its example does not list, and `test/render.test.ts` keeps `render.yaml` in step: secrets and outputs are `sync: false`, public values are literals.

| Owner | Variables |
| --- | --- |
| Operator secret | `SESSION_SECRET`, `PRIVY_APP_SECRET`, `JUPITER_API_KEY`, `SLATE_JUPITER_WS`, `SLATE_PREDICT_WS`, `SLATE_READINGS_WS`, `KORA_API_KEY`, `CRANK_SIGNER`, `CRANK_HEARTBEAT_SECRET`, `CRANK_READ_RPC`, `CRANK_SEND_RPCS`, `KEEPER_PREDICT_RPC`, `KEEPER_READINGS_RPC`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, and the gateway's Kora and payer keys. Never commit them. |
| Deployment output | Origins and addresses this deployment produces: `ACCOUNT_ALLOWED_ORIGIN`, `SLATE_ALLOWED_ORIGIN`, `STREAMER_ALLOWED_ORIGIN`, `CRANK_ALLOWED_ORIGIN`, `ACCOUNT_URL`, `STREAMER_URL`, `CRANK_HEARTBEAT_URL`, `SIGN_IN_DOMAIN`, `COOKIE_DOMAIN`, `PRIVY_APP_ID`, `STREAMER_ALLOWLIST`, `CRANK_HOST`, and the operator's Readings program in `SLATE_READINGS_PROGRAM` and `CRANK_PROGRAM_ID`. |
| Public | `PREDICT_COLLATERAL_MINT`, `SLATE_PREDICT_PROGRAM`, `JUPITER_BASE_URL`, `STREAMER_MODE`, `READINGS_RETAIN_SAMPLE_LOGS`, `CRANK_FEE_CAP_LAMPORTS`, ports and file paths. |

`PREDICT_COLLATERAL_MINT` is required on both Crank hosts. They refuse to start without it. It must equal the app's `NEXT_PUBLIC_DEMO_MINT`.

### Where each value lands in the Game Day env example

[`packages/game-day/.env.example`](../../packages/game-day/.env.example) is the frontend's file, set in Vercel. These are the values it shares with the backend.

| Game Day variable | Set it to | Backend counterpart |
| --- | --- | --- |
| `NEXT_PUBLIC_PRIVY_APP_ID` | the Privy App ID | Account `PRIVY_APP_ID` (and `PRIVY_APP_SECRET`, secret, backend only) |
| `NEXT_PUBLIC_ACCOUNT_URL` | `https://account.$DOMAIN` | the origin behind Account |
| `NEXT_PUBLIC_SLATE_URL` | `https://slate.$DOMAIN` | the origin behind Slate |
| `NEXT_PUBLIC_STREAMER_URL` | `https://streamer.$DOMAIN` | Account `STREAMER_URL` |
| `NEXT_PUBLIC_KORA_RPC` | `https://kora.$DOMAIN` | the gateway origin |
| `NEXT_PUBLIC_DEMO_MINT` | `8m8VRDdvuxE4MQZBX8RqKMpuwqBYTQiME7n85Mw73j6A` | Crank `PREDICT_COLLATERAL_MINT` (same value) |
| `NEXT_PUBLIC_PREDICT_URL` | `https://pm-amm.xyz` | none |
| `NEXT_PUBLIC_PREDICT_PROGRAM` | `GV1FMG…` | Slate `SLATE_PREDICT_PROGRAM` |
| `NEXT_PUBLIC_READINGS_PROGRAM` | the operator's Readings program | Slate `SLATE_READINGS_PROGRAM`, Crank `CRANK_PROGRAM_ID` |
| `NEXT_PUBLIC_READINGS_RPC` or `_WS` | the cluster that hosts Readings | Slate `SLATE_READINGS_WS`, Crank `KEEPER_READINGS_RPC` |
| `NEXT_PUBLIC_DEVNET_RPC`, `_WS`, `NEXT_PUBLIC_STREAM_TRUSTED_DEVNET_RPC` | browser-restricted Devnet RPC URLs | Slate `SLATE_PREDICT_WS`, Crank `KEEPER_PREDICT_RPC` use server URLs |
| `NEXT_PUBLIC_MAINNET_RPC`, `_WS` | browser-restricted mainnet RPC URLs | Slate `SLATE_JUPITER_WS` uses a server URL |

The origin you give the app (for example `https://app.example.com`) is what the four `*_ALLOWED_ORIGIN` variables and the gateway's CORS list must hold.

## Crank and Streamer state

All of it sits on the compose volume `state`, mounted at `/state` in the Streamer and both Crank hosts:

| Path | Variable | Written by |
| --- | --- | --- |
| `/state/jobs.json` | `STREAMER_JOBS` | Streamer; hosts poll it |
| `/state/pairs` | `PAIR_DIR` | hosts; Streamer reads |
| `/state/stream-splits` | `STREAM_SPLITS_DIR` | hosts; Streamer reads |
| `/state/topups` | `TOPUP_DIR` | hosts; Streamer reads |
| `/state/pair-inputs` | `PAIR_INPUTS_DIR` | you: one `<mint>-<opening Unix second>.json` per pair, before the opening pass ([format](../../packages/slate-service/README.md)) |

Copy a pair input in with `docker compose cp <file> crank-host-a:/state/pair-inputs/`. Both hosts see it. `docker volume ls` lists `<project>_state` and `<project>_account-data`. Account's DB is `/data/account.json` on `account-data`. A restart keeps both. `docker compose down -v` deletes them.

## What is not here

- The Kora gateway image and its variables belong to ticket 25. Compose references it by `packages/kora-gateway/Dockerfile` and port 8090 under `--profile kora`, and `render.yaml` lists it with `PORT` only. Add its variables to `env/kora.env.example` and `render.yaml` from its README. It is expected to answer `GET /health`.
- The Crank hosts are not in `render.yaml` for the reason above.
- The build context is the repo root, filtered by `/.dockerignore`, which allows only the service packages and refuses env files, swap files and key material. Render and compose use the same context.
