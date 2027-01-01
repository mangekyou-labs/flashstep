# Rehearsal stack

Runs the Game Day backend from the existing entry points: Account, Slate, the Streamer console, the Crank heartbeat board, two Crank hosts and the Kora gateway (`packages/kora-gateway`, port 8090, `GET /health`, gateway and Kora v3.1.0 in one image). `deploy/rehearsal/Dockerfile` builds one image for every service but the gateway. The command picks the service.

## Where it runs

The Kora gateway runs under the `kora` compose profile (`docker compose --profile kora up -d --build`), never by default and never on Render. `render.yaml` intentionally covers only Account and Slate: they are the only services that need no shared disk.

| Where | What runs | State |
| --- | --- | --- |
| Render free tier (`render.yaml`) | Account and Slate | None. A free service sleeps when idle and has no disk, so Account's DB resets on restart (sessions and Follows go with it). |
| Compose on the operator's machine (`compose.yaml`) behind HTTPS | Streamer, heartbeat board, both Crank hosts (`--profile crank`) and the Kora gateway (`--profile kora`) | Named volume `state`, shared by the Streamer, both hosts and the gateway (read-only). Account's volume `account-data` is there if you run Account in compose too. |

Chosen design: the stateful services stay together on one machine, and only the stateless pair goes to Render. The Streamer writes the jobs file. Both Crank hosts read it and share pair, Split and top-up state with the Streamer. The gateway reads the jobs file to know the current Stream markets, and keeps its budgets in memory, so it runs as one instance. Render free has no disks and a disk belongs to one service, so nothing there can share a file. The alternative, one paid Render service with a disk running the Streamer, both hosts and the gateway, needs a process supervisor in a container, and it puts both Crank hosts on one machine and one RPC path, which defeats the failover they exist for. Compose also keeps both hosts independent: give each its own RPC providers in its env file.

Wire the two halves together with HTTPS origins. Give the machine a public name (a tunnel such as Cloudflare Tunnel or a host with ports 80 and 443 open) for `streamer.$DOMAIN`, `heartbeat.$DOMAIN` and `kora.$DOMAIN`. Account on Render takes `STREAMER_URL=https://streamer.$DOMAIN`, and the app takes the Render origin for `NEXT_PUBLIC_ACCOUNT_URL` and `NEXT_PUBLIC_SLATE_URL`. Everything can also run under compose; Render only saves you hosting Account and Slate.

## Local run

```sh
cd deploy/rehearsal
cp env/stack.env.example .env
for f in account slate streamer heartbeat; do cp env/$f.env.example env/$f.env; done
# fill in the env files, then:
docker compose up -d --build                    # proxy, Account, Slate, Streamer, heartbeat
cp env/crank-host.env.example env/crank-host-a.env   # and -b: set CRANK_HOST, RPCs and the signer
docker compose --profile crank up -d            # both Crank hosts
cp env/kora.env.example env/kora.env           # payer key, API key, RPC, origins, market authorities
docker compose --profile kora up -d --build     # the Kora gateway
```

Smoke test: `yarn workspace @flashstep/rehearsal-deploy smoke --crank --origin https://app.example.com`. It builds the image, starts the stack with Devnet RPC and generated throwaway keys, checks each service's health and CORS (GET and preflight) for the origin, restarts the Streamer and Account to check their volumes, and with `--crank` waits for both hosts on the heartbeat board and checks they see the shared volume. It stops the stack unless you pass `--keep`. Add `--kora` to start the gateway and call `getPayerSigner` through the proxy. With `--kora` it also checks that the gateway refuses `getPayerSigner` without a Privy token and answers one signed with a throwaway key. Privy sign-in itself is not exercised. Unit tests: `yarn workspace @flashstep/rehearsal-deploy test`.

## Routing and domains

For a persistent Devnet host, follow the [cutover, verification and rollback procedure](always-on.md).

Caddy (`Caddyfile`) gives each service one origin: `account.$DOMAIN`, `slate.$DOMAIN`, `streamer.$DOMAIN`, `heartbeat.$DOMAIN`, `kora.$DOMAIN`. Point all five DNS names at the host, set `DOMAIN` and clear `SITE_SCHEME` in `.env`, and Caddy gets certificates. The phone needs HTTPS. On Render each service gets its own `*.onrender.com` origin, so there is no proxy.

The Game Day browser signs in through its own `/api/account` routes, which forward to `NEXT_PUBLIC_ACCOUNT_URL`. Leave `COOKIE_DOMAIN` unset for Vercel Preview so the `SameSite=Lax` session cookie belongs to the Preview hostname. Games orders sent directly to Slate still need a shared cookie domain, for example `app.example.com` and `slate.example.com` with `COOKIE_DOMAIN=example.com`. `*.vercel.app` and `*.onrender.com` are public suffixes and do not count.

Account and Slate read `cf-ipcountry` or `x-vercel-ip-country` for regions. The proxy drops client-sent copies. For the read-only region check, put Cloudflare in front and follow the note in `Caddyfile`.

## Env vars by owner

Each service has an example in `env/`, split under `# == operator secret ==`, `# == deployment output ==` and `# == public ==`. `test/env-examples.test.ts` fails when a service reads a variable its example does not list, and `test/render.test.ts` keeps `render.yaml` in step: secrets and outputs are `sync: false`, public values are literals.

| Owner | Variables |
| --- | --- |
| Operator secret | `KORA_PRIVATE_KEY`, `RPC_URL`, `SESSION_SECRET`, `PRIVY_APP_SECRET`, `JUPITER_API_KEY`, `SLATE_JUPITER_WS`, `SLATE_PREDICT_WS`, `SLATE_READINGS_WS`, `KORA_API_KEY` (gateway and streamer fork mode), `SYNTHETIC_STREAMER_RPC`, `CRANK_SIGNER`, `CRANK_HEARTBEAT_SECRET`, `CRANK_READ_RPC`, `CRANK_SEND_RPCS`, `KEEPER_PREDICT_RPC`, `KEEPER_READINGS_RPC`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`. Never commit them. |
| Deployment output | Origins and addresses this deployment produces: `ACCOUNT_ALLOWED_ORIGIN`, `SLATE_ALLOWED_ORIGIN`, `STREAMER_ALLOWED_ORIGIN`, `CRANK_ALLOWED_ORIGIN`, `ACCOUNT_URL`, `STREAMER_URL`, `CRANK_HEARTBEAT_URL`, `ALLOWED_ORIGINS`, `MARKET_AUTHORITIES`, `SIGN_IN_DOMAIN`, `COOKIE_DOMAIN`, `PRIVY_APP_ID`, `STREAMER_ALLOWLIST`, `CRANK_HOST`, and the operator's Readings program in `SLATE_READINGS_PROGRAM` and `CRANK_PROGRAM_ID`. |
| Public | `PREDICT_COLLATERAL_MINT`, `DEMO_MINT`, `SLATE_PREDICT_PROGRAM`, `JUPITER_BASE_URL`, `STREAMER_MODE`, `SYNTHETIC_STREAMER`, `SYNTHETIC_STREAMER_PORT`, `READINGS_RETAIN_SAMPLE_LOGS`, `CRANK_FEE_CAP_LAMPORTS`, ports and file paths. |

`PREDICT_COLLATERAL_MINT` is required on both Crank hosts. They refuse to start without it. It must equal the app's `NEXT_PUBLIC_DEMO_MINT` and the gateway's `DEMO_MINT`.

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

The origin you give the app (for example `https://app.example.com`) is what the four `*_ALLOWED_ORIGIN` variables and the gateway's `ALLOWED_ORIGINS` must hold.

## Crank and Streamer state

All of it sits on the compose volume `state`, mounted at `/state` in the Streamer and both Crank hosts:

| Path | Variable | Written by |
| --- | --- | --- |
| `/state/jobs.json` | `STREAMER_JOBS`, gateway `JOBS_FILE` | Streamer; hosts and gateway read it |
| `/state/pairs` | `PAIR_DIR` | hosts; Streamer reads |
| `/state/stream-splits` | `STREAM_SPLITS_DIR` | hosts; Streamer reads |
| `/state/topups` | `TOPUP_DIR` | hosts; Streamer reads |
| `/state/pair-inputs` | `PAIR_INPUTS_DIR` | you: one `<mint>-<opening Unix second>.json` per pair, before the opening pass ([format](../../packages/slate-service/README.md)) |

Copy a pair input in with `docker compose cp <file> crank-host-a:/state/pair-inputs/`. Both hosts see it. `docker volume ls` lists `<project>_state` and `<project>_account-data`. Account's DB is `/data/account.json` on `account-data`. A restart keeps both. `docker compose down -v` deletes them.

## When the Crank misses a Reading

Start the hosts again. No other step is needed. A Reading needs a Pyth SOL/USD price from within 30 seconds of its pin, and the sponsored feed only holds the newest one. So a host that comes back later finds the signed update from around the pin in Solana's own transaction history, posts it, finalizes the Reading against it and closes what it posted. With too few Samples the market ends in a Split. With enough, it keeps its real result. If it was the opening Reading and it came more than 2 minutes late, the market is not seeded, so nobody can trade on an old opening price.

- It costs transaction fees only. Pyth's own API is not used: since 2026-08-26 it needs a paid key.
- `CRANK_READ_RPC` must still have the transactions from around the pin. If it doesn't, the host logs `late-failed` on each try and alerts once that the Reading `could not be finalized late`. It keeps trying, further apart each time, up to every 5 minutes. Point `CRANK_READ_RPC` at a provider with longer history and restart the host.
- A Split pays YES holders from the resolver's wallet. If it is short of Demo USDC, an alert says how much is needed. Nothing is signed until it is funded, and then the next pass pays.

## Synthetic Streamer (Devnet rehearsals only)

For a rehearsal with no Stream to verify, the operator can open an Up or down market on a chosen coin without one. It is labelled a rehearsal everywhere, is never verified, has no Streamer wallet or URL, and gives nobody attribution. It proves nothing about who controls a Stream.

It is off by default. To turn it on, set these in `env/streamer.env` and recreate the Streamer (`docker compose up -d streamer`):

```sh
SYNTHETIC_STREAMER=devnet
SYNTHETIC_STREAMER_RPC=<a Devnet RPC URL>
```

Any other non-empty value stops the service, and so does `STREAMER_MODE=fork` or a missing RPC.

Then open a market (5 or 15 minutes, one at a time per coin):

```sh
docker compose exec streamer yarn workspace @flashstep/crank-service synthetic:open --mint <mint> --coin <ticker> --window 15
```

- The Streamer checks its RPC's genesis hash before each opening and opens nothing unless it is Devnet's.
- Each Crank host checks again. Every RPC it would use (`CRANK_READ_RPC`, all of `CRANK_SEND_RPCS`, `KEEPER_PREDICT_RPC`, `KEEPER_READINGS_RPC`) must be on Devnet, or the host neither samples nor opens. It logs `"synthetic":"refused"` for a wrong cluster, and `"synthetic":"waiting"` while an RPC doesn't answer. After fixing a wrong RPC, recreate the host.
- The market's name on chain starts with `Rehearsal: `, for example `Rehearsal: $COIN Up in 15 min`. The app never shows a market with that name under a verified Stream, even when the Streamer service is down or its answer is old.
- Run the Streamer, both Crank hosts and the app from the same build. An older Crank host doesn't know the label: it would skip its check and leave `Rehearsal: ` out of the name.
- The trigger listens on `127.0.0.1:3501` inside the Streamer container. Compose and Caddy don't publish it. Keep it that way: it has no password.
- To turn it off, clear `SYNTHETIC_STREAMER` and recreate the Streamer. The coin leaves the Stream list, `GET /streams` still names its markets in `syntheticMarkets` so the app never shows them as a Stream's, and its markets still show their result so Traders can claim.

## What is not here

- The Crank hosts, Streamer, heartbeat board and gateway are not in `render.yaml`, for the shared-state reason above.
- The gateway needs `KORA_PRIVATE_KEY` (a Devnet fee payer funded with Devnet SOL only), `KORA_PAYER` (that key's public address, required), `KORA_API_KEY` and `RPC_URL`, plus `ALLOWED_ORIGINS`, `DEMO_MINT`, `JOBS_FILE`, `MARKET_AUTHORITIES`, `PRIVY_APP_ID` and `PRIVY_VERIFICATION_KEY` (both public: the gateway never holds the Privy app secret). `MARKET_AUTHORITIES` is the Crank resolver key's public address, which exists only after you set `CRANK_SIGNER`. Fill them in `env/kora.env`. The smoke script uses throwaway values.
- The build context is the repo root. `/.dockerignore` allows only the service packages and refuses env files, swap files and key material. The gateway image has its own `packages/kora-gateway/Dockerfile.dockerignore`.
