# 17: Demo rehearsal (HITL)

**Source:** [the spec](../../memecoin-game-day/spec.md).

**Blocked by:** 01, 02, 03, 04, 05, 06, 07, 08, 09, 10, 11, 12, 13, 14, 15, 16

**Status:** ready-for-human

**What to build:** a scripted run of the whole grant demo with the user, on mainnet (Readings program, Games) and devnet (Predict). The user deploys the Readings program and holds every signing key. A Streamer opens a pair and an Up or down on a chosen coin; a new Trader arrives from a shared link in a phone's in-app browser, signs in by email, gets demo USDC, trades a Stream market, Follows a Team, trades a Game in a Full-tier region, watches both settle, Checks the Stream report and claims. Repeat in a read-only region via VPN to confirm the gate.

- [ ] Every step works or is recorded as failed, with what broke
- [ ] The Jupiter written-OK status is stated in the demo, as the spec requires
- [ ] Results, costs (SOL, RPC, Jupiter tier) and any spec corrections are written in the resolution

## Rehearsal preflight

The hosted rehearsal is awaiting provisioning.

1. Start Account, Slate, Game Day, Streamer and the Crank against the selected rehearsal endpoints. Use the operator’s mainnet Readings deployment and devnet Predict. Keep the app and API URLs reachable over HTTPS for the phone. Check that Slate can read Account sessions and sees the trusted geo headers on both region routes.
2. On both Crank hosts, retain the SampleLogs for the new demo Readings with `READINGS_RETAIN_SAMPLE_LOGS=1` and supply the pair's pin-specific venue history through `PAIR_INPUTS_DIR`. Have the history ready by the opening pin so the Crank can read and verify the venue reserve within the following 30 seconds. Share the job, pair, Split marker and top-up state paths across both hosts and the Streamer service. Point the browser's Readings RPC at the actual Readings cluster. See the [Slate service runbook](../../../packages/slate-service/README.md) for the input file format.
3. Set `NEXT_PUBLIC_DEVNET_RPC` for reads, simulation and confirmation, `NEXT_PUBLIC_STREAM_TRUSTED_DEVNET_RPC` for submission, and `NEXT_PUBLIC_DEMO_MINT` for Predict devnet Demo USDC. Set `NEXT_PUBLIC_KORA_RPC` to the browser-accessible HTTPS authorization gateway for a funded, free-pricing Kora devnet payer. Scope CORS to the rehearsal origin and apply the gateway policy for eligible Stream buy, sell, and claim transactions. Keep Kora credentials and payer keys private. [Flashstep Game Day README](../../../packages/game-day/README.md#phase-1-predict-stream-sponsorship)
4. Open both Templates from the Streamer console. Start the one-hour mirrored pair early enough to observe its settlement. From a fresh phone browser, follow the short link, sign in, confirm the Trader starts with zero SOL, then use the demo faucet, buy, sell part of the position, and record the later settlement, Check and claim. Verify the overlay in OBS and the X or Telegram in-app link. Run the Jupiter Game flow in Full and repeat the gate test in read-only.
5. Write down the exact Jupiter written-OK status, per-step outcomes, transaction signatures where applicable, SOL spent by cluster, RPC and Jupiter tiers and costs, and any needed spec corrections.

Run `/dev/privy-check` with the rehearsal Privy app and the Kora gateway configured with a narrowly scoped Memo allowance. Record wallet discovery and v0 co-signing.

Predict’s upstream mint service pays for the faucet transaction and the Trader’s Demo USDC token account. The faucet can also drip SOL, so arrange for the Predict operator to disable the drip for the zero-SOL rehearsal. Record the service payer and the confirmed balance change. The service-paid faucet is a deviation from strict Kora sponsorship for the faucet. Moving faucet sponsorship to Kora requires an upstream API change. [Flashstep Game Day README](../../../packages/game-day/README.md#phase-1-predict-stream-sponsorship)

## Hosted preflight findings (2026-12-10)

- The configured Helius Devnet key accepted `sendTransaction` from an unfunded throwaway signer with preflight skipped (`24KRNvVC…prk4z`). It answers CORS preflight for the public Vercel origin. `NEXT_PUBLIC_STREAM_TRUSTED_DEVNET_RPC` can reuse it. Because the key ships to the browser, restrict it to the rehearsal origin in Helius access control.
- The public Predict app at `https://pm-amm.xyz/api/faucet` answered a `player` request for a zero-SOL throwaway wallet (`25XkBU9J…JptR`). Service payer `6hAvuJ9q…g5By` paid. The wallet stayed at 0 lamports, so no SOL drip was observed. It minted 1,000 of `8m8VRDdvuxE4MQZBX8RqKMpuwqBYTQiME7n85Mw73j6A`, **not** the configured Demo USDC `3WQ8hC…MEWZ`. The last 40 `GV1FMG…` Predict transactions used `3WQ8hC…` as collateral (mint authority `EftrgEw3…2vi`, active 2026-12-08). The faucet for `3WQ8hC…` is still unidentified.
- `integration/solana-game-day` is not on the Flashstep remote. Vercel project `flashstep-game-day` (root `packages/game-day`) has no Preview env vars. Its only team domain belongs to another project. A shared registrable domain is needed for Account's `SameSite=Lax` session cookie.
- No Kora authorization gateway or service packaging existed. Tickets [25](25-kora-authorization-gateway.md) and [26](26-deployable-rehearsal-stack.md) add them.
- Flashstep `integration/solana-game-day` at `7e46de5` is pushed. It adds the Kora gateway (25), the rehearsal stack (26) and the configurable Demo USDC mint (27), plus the review fixes: the gateway now requires a Privy identity token whose linked embedded Solana wallet is the Trader, caps sponsor-paid ATAs per wallet, requires `KORA_PAYER`, and renders `kora.toml` from `DEMO_MINT` and `ALLOW_PRIVY_MEMO`. Tests passed: kora-gateway 83, predict-client 55, game-day 344, crank-service 117, account-service 42 and rehearsal-deploy 19. Real Kora v2.0.5 on Surfpool passed 5 of 5. Before hosted sponsorship, turn on identity tokens in the Privy dashboard and set the gateway's `PRIVY_APP_ID` and `PRIVY_VERIFICATION_KEY`. The compute limit stays 1,400,000 because the real builders set it and vetting is byte-exact. Measuring and lowering it is a follow-up.

- Render (free, Singapore, auto-deploy from `integration/solana-game-day`) runs Account at `https://flashstep-account.onrender.com` and Slate at `https://flashstep-slate.onrender.com`, created through the Render API. Both returned HTTP 200 on their health routes with CORS for the Preview branch origin `https://flashstep-game-day-git-integration-6da77a-gadillacers-projects.vercel.app`. Account has the Privy secret, App ID and a generated session secret. Slate has the Devnet Predict WebSocket; its Mainnet Jupiter and Readings feeds wait on a Mainnet RPC and the Readings program.
- Planning moved from the challenge repo into Flashstep `.scratch/` on 2026-12-10.
- **Deviation (2026-12-10): Readings runs on Devnet for the rehearsal.** The operator had no Mainnet SOL for the deploy, and the old program id's keypair was lost. Readings got a new id, `4U54kANUpUePr2c758T1UjWjpjBoNVLu7SbA8PnSjiZh` (Flashstep `10bc086`). It is deployed on Devnet with upgrade authority `ECmGsG…YSFy`, config `3F1SKh…64qz`, and the Crank resolver `FYQbpA…VFTA` as the only Crank. Pump.fun and PumpSwap are live on Devnet, and the sponsored Pyth SOL/USD feed is fresh there. So Streams sample Devnet Pump.fun coins, and `NEXT_PUBLIC_READINGS_RPC`/`_WS`, `SLATE_READINGS_WS` and `KEEPER_READINGS_RPC` point at Devnet. Devnet accepts only SBPF v3 deploys since SIMD-0500 (epoch 1224): build with `cargo build-sbf --arch v3 --tools-version v1.57` and deploy with the Agave 4.x CLI. Before Mainnet, deploy the same v3 build to Mainnet under a new id.
- Hosted stack (2026-12-10): Streamer, heartbeat board, both Crank hosts (memory key) and the Kora gateway run under compose on the operator's Mac behind Cloudflare quick tunnels, whose URLs change on restart. Kora payer `4AMSDP…2Juq` holds 3 Devnet SOL. Vercel Preview env is set in full.

## Hosted Devnet results (2026-12-10)

- The rehearsal stack smoke test with Crank and Kora passed all 21 checks. Public Account, Slate, Streamer, heartbeat and Kora health checks passed. Streamer `GET /streams` returned HTTP 200 with Preview CORS after recreating only Streamer with the new wallet allowlisted. The heartbeat board showed both Crank hosts reporting and host `a` leading.
- Email sign-in produced the embedded Devnet Trader `3k1Hjf9cQSuFkGcXMLzPMVdTmgK8duv2x4ymcym6zvMn`. The Wallet Standard registry was empty in the rehearsal browser. Privy's embedded signer fallback passed the v0 Memo co-signing check in `/dev/privy-check` with the configured Kora payer `4AMSDPU8xAuy2dtxymgjNRyi8AXxawZh5Y1R6JWP2Juq`.
- A direct request to Predict's faucet for that Trader succeeded in Devnet slot 531506416. The service paid 5,000 lamports, the Trader stayed at 0 lamports, and the Trader received 1,000 Demo USDC. The browser faucet button and phone sign-in still need a live check.
- Both Readings and Predict are executable on Devnet. The only authorized Readings Crank, `FYQbpAcP8njEsqrcZqRKREZrhXasnjHuJ7jE3rCCVFTA`, held 3 SOL and 1,000 Demo USDC at preflight. Predict market initialization also creates its required fee accounts for the configured mint.
- Up or down candidate `CnbihTpdezuNxbrqGgAe2a1d8N9eoF9mTKNgdDXM6XVr` had recent successful Devnet Pump.fun trades and a live canonical SOL curve `7xMs7kRsTRzuikzt8fgASYHLavjghALLoJs2nDMmC1WP`. The mint authority was revoked. The curve had no Mayhem flag and held about 0.127 SOL of real quote reserve. This gives the wider mirrored pair a cap of about $0.045 at the observed SOL/USD price, below its $50 floor. The shared volume had no pair-input directory or Stream jobs. The mirrored pair still needs an eligible funded venue and real price history for the hour ending at the actual opening pin.
- Streamer registration still needs a wallet exposed to the console through Wallet Standard with message signing. Verification then needs a matching Pump.fun livestream creator or the one-time code in a public Stream title or description the operator controls. The operator confirmed they control neither a Devnet Pump.fun coin nor a public Stream URL. This blocked hosted Stream registration and opening.

## Local preflight results

- At Flashstep `3042920`, the merged Phase 1 sponsorship implementation passed all 602 regular tests, all five workspace type checks, and the Game Day production build. An independent run on the integration checkout passed all four offline Surfpool tests. The local Trader started at zero SOL and remained at zero after the sponsored buy and sell. The claim started at zero SOL, used the sponsor as fee payer, and credited the Trader 4,078,560 lamports in rent when Predict closed both outcome token accounts.
- At Flashstep `b1c9628`, all 597 tests, all five workspace type checks and the Game Day production build passed. This includes local coverage for the mirrored-pair capture window, the Privy wallet registry check and the Kora co-signing response. The build includes `/dev/privy-check` for the hosted rehearsal.
- At Flashstep `996712f`, the production Game Day build passed. Focused tests passed for Game Day (82) and Slate region and order handling (20).
- Chromium with emulated region headers opened a Stream deep link, allowed the Full-tier Game sign-in prompt, disabled the Game ticket in Games read-only, and showed the block page in the Nothing tier. The fixture Check matched the synthetic Readings and Split top-up. The local short-link route redirected to market detail, an invalid slug returned 404, and the overlay route loaded.
- Chrome DevTools MCP exercised the production preview at `b1c9628`. It switched between the three tabs and confirmed that the fixture Split report matched its synthetic Readings. That preview uses sample balances and markets.
- The local Game Day app connected to Slate and displayed 11 actual Jupiter football markets after the initial refresh. The Games tab stayed read-only with no geo header. At a 390 px viewport, following a team changed its Game to a followed row and persisted after reload. Signing in and placing a Game order were outside this read-only check.
- Chrome confirmed a $5 test-USDC buy, a sell that cleared the position, and a separate claim that removed the winning position and raised the test balance from $495.00 to $504.48. These orders ran on a disposable loopback validator against the fork. The claim used a market settled from synthetic Readings. The Phase 1 devnet Predict and hosted Kora checks remain pending.
- Phase 1 uses a confirmed venue reserve read near the opening pin for the advisory Liquidity cap. The finalized Reading does not attest that reserve. Record the capture timing when exercising the mirrored pair.

## Rehearsal record

For each row, record pass, fail, or pending. Include the public transaction signature or the visible error where applicable.

| Step | Evidence to record | Live status |
| --- | --- | --- |
| Streamer verification and both Templates | Coin mint, market addresses, pair opening pin, and both legs visible | Pending. Trader wallet allowlisted. Console wallet, verified Stream and eligible mirrored-pair history outstanding. |
| Share link and OBS overlay | Device, in-app browser, short-link destination, live price and result in OBS | Pending |
| Email sign-in and Demo USDC faucet | Fresh email session, confirmed Trader SOL before and after the faucet, Demo USDC received, faucet signature and actual service fee payer | Email sign-in and direct faucet passed. Trader 0 → 0 lamports, +1,000 of mint `8m8VRDdvuxE4MQZBX8RqKMpuwqBYTQiME7n85Mw73j6A`. [Devnet receipt](https://explorer.solana.com/tx/5WS6VGmy2unWSeKPmP3TZcPNXwEJkDyyqBRrJ2bJaQSv4stFR5NgQQBUXdMeRBGuRDDPsiAG2MWSq2XmLvo2GEdi?cluster=devnet), slot 531506416. Service payer `6hAvuJ9qJjPLyeT7RdE4SVFdwBaBAo2YS4B4iZnjg5By` paid 5,000 lamports. Browser faucet button and phone pass pending. |
| Stream buy | Confirmed Trader SOL before and after, shares received, devnet signature and actual Kora fee payer | Pending |
| Stream sell | Confirmed Trader SOL before and after, shares sold and Demo USDC received, devnet signature and actual Kora fee payer | Pending |
| Full-tier Game trade | Follow persists after sign-in, first-trade declaration, confirmed mainnet order | Pending |
| Stream settlement and claim | Finalized Readings, browser Check result, confirmed Trader SOL before and after, Demo USDC and outcome account rent credited, devnet signature and actual Kora fee payer | Pending |
| Game settlement and claim | Settled Game and confirmed Game claim | Pending |
| Games read-only | Region shown by the deployed edge, Game order refusal, and Stream browsing available | Pending |
| Privy and Kora build checks | Wallet discovery result or Privy signer fallback, plus verified v0 co-sign result | Passed via Privy signer fallback. Registry empty, v0 Kora co-sign verified against the configured Devnet payer. |

- Jupiter written-OK status and wording used in the demo: pending operator record.
- Mainnet SOL, devnet SOL, RPC plan and cost, Jupiter tier and cost: pending live measurement.
- Spec corrections: pending live results.
