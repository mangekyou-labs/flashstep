# Running the crank

Label: wayfinder:grilling
Type: grilling
Status: resolved
Blocked by: 05, 17
Assignee: MrSufferer

## Question

[How a Reading works on Solana](10-how-a-reading-works-on-solana.md) made the crank the only writer of Samples: it samples every slot through each 30-second lookback, posts Pyth SOL/USD at the pinned time, and a thin or uncovered lookback ends in a Split. Who runs it, and how? Cover how many independent crank keys and hosts (one bot, several, TukTuk as a second scheduler), how crank keys are added and removed and who holds that authority, landing Samples every slot under congestion (priority fees, Jito, several RPCs), cost per Reading and per game day given the Templates' lengths, who pays it, and how a missed lookback is noticed and shown to Traders. In phase 1 ([Use Predict or build our own pm-AMM](25-use-predict-or-build-our-own-pm-amm.md)), the crank key also creates each Stream market on Predict, which makes it the market's resolution authority. It then calls `resolve_market` after `end_ts` with the side the Readings give. So settle is no longer permissionless in phase 1, and the safety of the crank key decides who wins. Cover how that key is held, what happens if it is down at `end_ts`, and how a Trader checks the reported side against the Readings. [How Stream markets trade on the pm-AMM](17-how-stream-markets-trade-on-the-pm-amm.md) gives the crank more phase-1 jobs. Cover that load too: computing the Above a market cap seed price off-chain from 1-hour realised volatility, creating Up or down markets at least 5 minutes before `end_ts` and depositing the $50 seed the moment the start lookback closes, and, in a Split case, resolving No and then sending each YES holder 50¢ per share from a holder snapshot. In phase 2 a late `settle` needs no answer here: it is permissionless, and Expired already covers it.

## Solana skills

solana-dev: keychain.md (Keychain signers for the crank keys), programs/design-patterns.md (cranks, allowlisted signer accounts), transactions-v1.md (priority fees on crank transactions), surfpool/cheatcodes.md (congestion and missed-slot scenarios).

## Resolution

Resolved 2026-12-05 by grilling. The **Crank** is our own service. In phase 1 it records Samples on mainnet and reports results to Predict on devnet. In phase 2 it only records Samples.

**Where Samples live in phase 1.** Predict runs on devnet, but the coins only trade on mainnet, and a devnet program can't read mainnet accounts. So phase 1 deploys our **Readings-only program on mainnet**. It holds no money and records Samples from the real curve or canonical PumpSwap pool, exactly as [How a Reading works on Solana](10-how-a-reading-works-on-solana.md) describes. The Crank reads the median from it and reports to Predict on devnet. This is the program phase 2 needs anyway. It makes every phase-1 report checkable against a public record. An off-chain log was rejected because plain RPC can't read an account's past state, so nobody could check it. Mirroring pool state to devnet was rejected because it is still only our word. The user deploys the program.

**Processes, hosts and keys.**
- *Phase 1:* one service with two roles:
  - **Sampler**: writes Samples, and posts Pyth SOL/USD at the pinned time.
  - **Market keeper**: creates each Predict market at least 5 minutes before `end_ts`, computes the Above a market cap seed from 1-hour σ, deposits the $50 seed when the start lookback closes, calls `resolve_market` and sends Split top-ups.

  It runs on two hosts, each with a different RPC provider. Both hosts sample, and the program drops a duplicate Sample in the same slot. One host leads the market-keeper jobs, and the standby takes over when the leader's heartbeat stops.

  There are two keys, both in Solana Keychain, so no keypair files sit on the hosts:
  - a **sampler key** that only pays fees;
  - a **resolver key** that is `market.authority` on every Predict market and holds the mock USDC. It is a new key each game day, so losing it strands at most one day's markets.
- *Phase 2:* two allowlisted sampler keys, one per host, each with its own RPC provider. There is no resolver key, because settle is permissionless. TukTuk is not used: it schedules tasks and can't sample every slot.

**Authority over crank keys.** A **2-of-3 Squads multisig** holds the phase-2 `GlobalConfig` crank-key allowlist and the upgrade authority of the Readings program. Every allowlist change emits an event and appears on a public status page. Phase 1 can't rotate keys, because Predict fixes `market.authority` when a market is created. A new resolver key each game day caps the damage.

**Resolver down at `end_ts` (phase 1).** The standby host signs with the same Keychain key. `resolve_market` is final, so a duplicate call just fails. We promise to resolve within **10 minutes** of the end Reading. Past that the market shows **Late**. If it is never resolved, holders have only `redeem_pair`, and the screen discloses this. Phase 2's 24-hour Expired Split is the real fix.

**Landing Samples under congestion (mainnet, both phases).**
- Each Sample records the slot it lands in, so a late transaction lands in another slot instead of being wrong. The thin-data rule (at least 20 of about 75 slots, and every 5-second slice covered) absorbs some losses.
- Each Sample goes to two staked (SWQoS) RPCs.
- The priority fee is dynamic, at the 75th percentile of recent fees on the accounts the Sample writes, with a hard cap per Reading.
- No Jito bundles: a Sample needs no atomicity, and tips cost more.
- Transactions are v0.
- Each Reading is its own account, so concurrent markets' Samples never contend for a write lock.

**Cost and who pays.** Two samplers on about 50 markets in a game day cost about **0.1 SOL** in fees: about 0.001 SOL per Reading and about 0.002 SOL per market. On top of that, about 0.015 SOL of rent per Reading account is tied up and refunded when the account closes at settlement, about 0.3 SOL at peak. The real cost is two staked RPC plans at a fixed monthly price (unverified). Devnet market creation and the $50 mock seed cost nothing. **We pay everything in phase 1** from the grant budget. ~~In phase 2 the crank's cost per market comes out of fees before the LP split.~~ **Revised by [The money](09-the-money.md) on 2026-12-07:** in phase 2 the crank's cost comes out of the product's share, and the vault's 80% is gross.

**How a Trader checks a phase-1 report.** A Stream market's drill-down shows:
- "Reported by our crank" with the resolver key's address;
- links to both mainnet Reading accounts;
- the Sample count, the median and the rule;
- a **Check** button that rereads the Samples in the browser, recomputes the median, and shows ✓ or a red **"Report disagrees with Readings"**.

A lie can't be undone in phase 1, but it is visible.

**Noticing and showing a missed lookback or an outage.**
- *During a lookback*, the market card shows live progress ("Samples 41 / ≥20 · slices 5/6") read over the websocket from the Reading account.
- *Monitoring*: each host posts a heartbeat. You get a Telegram alert on an empty 5-second slice, a heartbeat older than 15 seconds, or a resolve not sent within 2 minutes of the end Reading.
- *On the screen*, a stale heartbeat puts a **"Crank delayed"** banner on every Stream market, and no new markets open until the Crank recovers. Predict can't pause in phase 1, so open markets keep trading, and the banner says so.
- *After a thin lookback*, the market shows **"Split: too few Samples"**, and the Check confirms it.

**Phase-1 Split top-up.**
1. The Crank calls `resolve_market(No)`.
2. It snapshots YES holders with `getProgramAccounts` on the YES mint at a slot no earlier than the resolve. Once No is final, YES is worthless, so nobody gains by moving it.
3. It leaves out the pool's own YES. We are the only Liquidity provider in phase 1.
4. It sends 0.5 mock USDC per share to each holder's ATA, creating ATAs where needed and batching transfers.
5. It publishes the snapshot (slot, holders, amounts) beside the market for the Check.

**Glossary:** added **Crank**.

Properties to re-prove (Readings program, both phases):
- only allowlisted keys write Samples;
- at most one Sample per slot per Reading;
- only the multisig changes the allowlist;
- a closed Reading account refunds its rent and can't be reopened with different Samples.
