# 30: An always-on host for the Crank, Streamer and Kora gateway

**Source:** [Ticket 17](17-demo-rehearsal.md), hosted run of 2026-12-22. [Rehearsal runbook](../../../deploy/rehearsal/README.md).

**Blocked by:** None (can start immediately)

**Status:** ready-for-human

**Assignee:** MrSufferer

**Why:** the stateful services run on the operator's laptop. It slept 46 s before a Cutoff, the closing Reading was missed, and that market is stuck with a Trader's shares in it. The Cloudflare quick tunnels also expired. A new tunnel URL needs a Vercel variable change, a rebuild and a manual alias move, because `NEXT_PUBLIC_*` values are fixed at build time.

**What to build:** run `deploy/rehearsal/compose.yaml` on a machine that stays on, with fixed HTTPS names for the Streamer, heartbeat board and Kora gateway. Devnet only.

## Decision for the user first

The agent brings two or three options with current prices, checked that day. The user picks one, pays for it and owns the account and domain. No paid plan without a clear yes.

- The stack needs one machine with a persistent shared disk: the Streamer writes the jobs file, both Crank hosts share state with it, and the gateway reads it. Free Render services sleep and have no disk, so they do not fit.
- On the laptop the containers used about 640 MB of memory in total while mostly idle. Size from a measurement taken during a lookback, and leave room for image builds or build elsewhere.
- Both Crank hosts on one machine survive a process crash, not a machine failure. Say so in the runbook. A second machine needs shared state and is out of scope here.

**Options checked 2026-12-22:** [host options](../research/30-host-options.md). Nothing has been bought or moved.

**Decision 2026-12-23:** no paid host. The free option, Oracle Always Free, needs the user to sign up with a card, so it is skipped for now. The stack stays on the laptop with quick tunnels, kept awake during rehearsals. This ticket waits until a host is available.

## Work

- Bring the stack up with `--profile crank --profile kora` and Caddy certificates on fixed names.
- Move secrets without printing them. Keep one resolver key and one Kora payer. Stop the laptop's Crank hosts and gateway before starting the new ones, so two gateways never run separate budgets.
- Move the `state` volume, or record why a fresh one is safe. Existing markets must stay listed and claimable.
- Start on boot, restart on failure, and alert the operator when a heartbeat goes stale.
- Update the Preview's Streamer and Kora URLs once, and `STREAMER_URL` on Render's Account so `/s/<id>` links work again.
- Look at the two HTTP 429 sampler errors on host b (22:38:06 and 22:53:24 on 2026-12-22). Give each host enough RPC allowance for a full lookback.
- A leader whose RPC refuses it keeps the lead, because its heartbeat is still fresh, so nothing settles. Seen on 2026-12-23 with host b on the public Devnet RPC. Fixed in code (`crank-service/src/rpc-health.ts`): after three refused passes in a row the leader stops leading if the other host is alive and well. The heartbeat board must run the new image too, because it carries which hosts are refused. Giving host b its own RPC is still worth doing.

## Acceptance

- [ ] The user chose the host and approved any cost
- [ ] A 15-minute synthetic market opens, seeds, resolves and is claimed with the laptop off
- [ ] After a reboot of the host, both Crank hosts, the Streamer and the gateway return without help, on the same URLs
- [ ] `/m/<id>` and `/s/<id>` both open a market from the Preview
- [ ] No sampler 429 across one full market
- [ ] A stopped Crank host raises an alert that reaches the operator
- [x] The runbook covers setup, update, rollback and cost

## 2027-01-01 preparation

[Devnet cutover runbook](../../../deploy/rehearsal/always-on.md) added. The three shell blocks passed shell syntax checks. No host purchased, services moved, alerts sent or remote verification performed. The operator chose free services only, with the domain undecided. Account and Slate already use Render Free. The services have no Redis dependency. The [free hosting assessment](../../../deploy/rehearsal/always-on.md#free-hosting-decision) explains why D1 and R2 alone cannot replace the always-on host.

[Scheduled Devnet design](../../../deploy/rehearsal/free-devnet.md) proposes two on-demand Crank services on Render Free with Worker dispatch and D1 recovery. Test the cold-start and restart assumptions without signing before implementing the storage migration. No live acceptance checks have passed on this design.

## 2027-01-01 local probe

The [two-host probe](../../../deploy/rehearsal/probe/README.md) ran with Node 24.10.0, Wrangler 4.177.0, local D1 and two Node processes. A short-lived client submitted once and exited. A separate local driver invoked the scheduled handler. No signing, RPC or market data was involved.

- Stopped B during its first request and restarted it. All six reports arrived, with one retry on B and none on A.
- Spaced three ticks one minute apart with 75-second work. Both hosts reported two concurrent requests. All six succeeded on the first attempt in 75,006–75,024 ms each. RSS snapshots ranged from 42 to 45 MiB per host. This measures a timer and HTTP handling only.
- After review, restarted Wrangler between rounds with short work. All six reports arrived on the first attempt from the original job. Extra ticks and duplicate submissions left completed results unchanged.

Next run the probe on two sleeping Render Free services with the actual Cron Trigger. Record provider usage, cold starts and restart evidence before migrating state. Laptop-off acceptance remains open.

## 2027-01-02 hosted probe

Tested 0b4ca11 on two Render Free web services with a Cloudflare Worker and D1. Times below are UTC on 2027-01-01. The submission client exited and the Cron Trigger dispatched the work. The laptop stayed on for observation. Each request simulated work with a 75-second timer.

- Submitted warm-restart-01 at 18:00:41. The first tick after deployment arrived at 18:05:40. Restarted B around 18:06:30. Its first request returned HTTP 502 after 60.4 seconds. The 18:07:40 retry recovered it. Confirmed all six reports by 18:10:03 with one retry total.
- Submitted cold-01 at 18:26:14 after over 16 idle minutes. Both process IDs changed. Dispatch began at 18:26:40 and both hosts received work around 18:26:53. First requests took 87.617 and 87.607 seconds including about 12.6 seconds of startup and network overhead. All six reports succeeded on the first attempt by the 18:30:14 check.
- Each host handled two overlapping requests. Repeating either completed job ID left results unchanged. RSS snapshots ranged from 58.4 to 60.5 MiB. Observed scheduled Worker CPU reached 9 ms against a 10 ms budget. D1 reported 698 rows read and 70 written including polling at 18:30:30. Report bodies totaled 2,304 bytes. Provider peak memory, total traffic and final account usage remain unverified.
- Disabled the schedule, public Worker route and previews. Retained the two services, Worker and isolated D1 database.

Check provider usage before further load. Next evaluate D1 leases and the real sampler under cold starts. This probe used no RPC, market state or signing. The 15-minute laptop-off Devnet settlement and claim test remains open.

## 2027-01-02 local D1 and Sampler tests

[Local rehearsal](../../../deploy/rehearsal/free-devnet.md#local-d1-rehearsal) passed four Miniflare scenarios plus 223 Crank and 121 gateway tests. The Sampler now wakes with subsecond precision. The new adapters are isolated from deployed services. Authenticated transport, bounded dispatch, on-chain reconciliation, migration and laptop-off acceptance remain open.

## 2027-01-02 authenticated dispatch and recovery

[Local Worker and host rehearsal](../../../deploy/rehearsal/free-devnet.md#local-worker-and-host-rehearsal) passed six integration tests, 226 Crank tests and 121 gateway tests. Both packages passed type checking. A replacement leader reconciled a simulated lost send response without broadcasting again. Read-only genesis checks returned Devnet for both hosts. The hosted probe remains paused. Keeper and gateway integration, migration checks and a signed laptop-off run remain open.

## 2027-01-02 keeper, shared gateway and archive check

[Integration runbook](../../../deploy/rehearsal/free-devnet.md#keeper-and-gateway-integration). The local Worker and both host adapters exercised keeper creation, seed, a tie, takeover after an ambiguous payment, completion and catalog retention against a simulated chain. The shared gateway rejected mismatched limits and replay. Seven integration checks, 226 Crank tests, 121 gateway tests and both type checks passed. The optional existing-volume test was skipped because Docker was stopped. Only a simulated archive was tested. No live state or hosted resources changed. Keep this ticket open for the remaining cutover and acceptance checks.

## 2027-01-02 Streamer intake and operator alerts

[Rehearsal runbook](../../../deploy/rehearsal/free-devnet.md#streamer-intake-and-operator-alerts). Local tests covered two-host readiness, resolver disagreement, request replay, publication, takeover, catalog retention and alert retries across restart. Eight integration tests, 226 Crank tests, 121 gateway tests and both type checks passed. Docker was stopped, so the offline volume check was skipped. Chain and Telegram delivery were simulated. Keep #30 open for state reconciliation, provider and cold-start checks, real alerts and hosted acceptance. The probe remains paused.

## 2027-01-02 offline migration rehearsal

Read the stopped Docker rehearsal_state volume without starting services or writing to the disk image. All four synthetic market addresses matched the expected PDAs, program, IDs, end times and Demo USDC mint. All four were resolved at finalized commitment. The single pending journal entry matched the completed [ticket 31](31-split-when-a-reading-is-missed.md) Split on market `17979414330001`. The signature, snapshot, amount and finalized source and recipient token deltas agree on 0.197224 Demo USDC. The signed wire stayed in the original volume and was excluded from the disposable copy. Do not resend it.

All nine local D1 tests passed. Four inactive plans and three records (marker, snapshot and Split) survived a database restart with no jobs due. The source image indicated filesystem journal recovery was needed. This is preliminary evidence only. Repeat from a clean, quiescent export before cutover and reconcile any changes. No live database, signing service or deployment changed.
