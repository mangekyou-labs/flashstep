# 06: A Crank that survives a host failure

**Source:** [the spec](../../memecoin-game-day/spec.md).

**Blocked by:** 04

**Status:** resolved

**Assignee:** MrSufferer

**What to build:** the Crank on two hosts with different RPC providers. Both sample; one leads market-keeper jobs and the standby takes over when the leader's heartbeat stops, signing with the same Keychain resolver key, which is new each game day. Traders see Late on a market not resolved within 10 minutes of its end Reading and a "Crank delayed" banner on every Stream market when the heartbeat is stale; no new markets open while it shows (open ones keep trading, and the banner says so). Telegram alerts fire on an empty 5-second slice, a heartbeat older than 15 s, or a resolve not sent within 2 minutes.

- [ ] Killing the leader mid-game-day hands resolves to the standby; a duplicate `resolve_market` fails harmlessly
- [ ] Late appears at 10 minutes; "Crank delayed" stacks with other source banners
- [ ] Each alert fires in a test that forces its condition
- [ ] Rotating the resolver key at the game-day boundary needs no code change

## Resolution

Merged to Flashstep `integration/solana-game-day` at 533b23b. Adds a Crank heartbeat with a leader/standby Coordinator, a heartbeat board (`yarn crank:heartbeat`), a host runner (`yarn crank:host`), and Telegram alerts in `packages/crank-service`, plus the "Crank delayed" banner and "Opening paused" state in the `packages/game-day` screen model. All four criteria are done:
- When the leader's heartbeat is over 15 s stale, the standby resolves. A duplicate `resolve_market` is logged `duplicate-resolve` and doesn't throw.
- Late shows at 10 minutes (tested at 599 s and 600 s). "Crank delayed" stacks with "Game prices delayed", and `createUpOrDown` refuses while the heartbeat is stale.
- Each alert fires once per incident in a test that forces its condition: an empty 5 s slice, a heartbeat over 15 s, and a resolve not sent 120 s after the end pin.
- The resolver key is only `CRANK_SIGNER`, so rotating it needs no code change.

Tests: `yarn crank:test` (45) and `yarn game-day:test` (66), with clean type checks. The leader-killed and duplicate-resolve cases use fake chains, not Surfpool.

**Partial:**
- Nothing in the live app fetches `GET /crank-status` into `Snapshot.crank` yet, so no banner shows live. NOTES.md says how to wire it.
- A crashed host is detected only after the 15 s timeout, so the banner can flash during takeover.

**User steps (real hosts, keys or tokens needed):**
1. Run the heartbeat board on a third host.
2. Run `yarn crank:host` on two hosts with different RPC providers and the same `CRANK_SIGNER`.
3. Create the Telegram bot and chat ID.
4. Rotate `CRANK_SIGNER` to the new resolver key on both hosts each game day.

The full commands are in the implementer's notes in NOTES.md.
