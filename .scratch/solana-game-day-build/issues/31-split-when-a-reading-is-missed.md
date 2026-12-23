# 31: End a market in a Split when a Reading was missed

**Source:** [Ticket 17](17-demo-rehearsal.md), hosted run of 2026-12-22. [Ticket 05](05-splits-the-top-up-and-the-check.md) (Splits and the top-up).

**Blocked by:** None (can start immediately)

**Status:** resolved

**Assignee:** MrSufferer

**Skills:** `solana-dev`, `mattpocock-skills:tdd`.

**Why:** if the Crank is down at the closing pin, the market never settles. `finalize_reading` needs a Pyth account published within 30 s of the pin, and the Crank only reads the sponsored feed, which has moved on by the time it is back. `Sampler.finalize` gives up after 120 tries, and `advanceMarket` then ignores "not finalized" forever. The spec already says a thin Reading ends in a Split. A Reading with no Samples is as thin as it gets, but nothing can finalize it.

**What to build:** the Crank finishes such a Reading late, and the existing thin-Reading path pays the Split.

## Preferred design

Finalize late with a historical Pyth price. The program accepts any price account owned by the Pyth receiver with the right feed and a `publish_time` within 30 s of the pin. It does not require the sponsored account. Fetch the signed update for the pinned time, post it to the receiver, and pass that account to `finalize_reading`. With no Samples in the window the Reading comes out thin, `decideUpOrDown` returns a Split, and the keeper resolves No and tops up YES holders as it does today. No program change is needed, and the browser Check still has a finalized Reading to verify.

Check these before building, from current Pyth docs and on Devnet:

- how far back signed updates are served, and on what terms
- that the Devnet receiver accepts them at the full verification level `parse_pyth_sol_usd` requires
- the cost of posting one, and closing the account afterwards to recover rent

If historical updates turn out not to work, stop and ask the user. The alternative is an operator-reported Split with no finalized Reading behind it. That weakens the Check and needs its own label.

## Rules

- Never invent a side. A Reading with enough Samples that was only finalized late keeps its real result.
- Try the sponsored feed first. Use the late path only when it can no longer qualify.
- Late finalizing survives a restart and works from either host. Two hosts racing is harmless.
- If the Reading account was never opened, open it and then finalize it. `open_reading` has no time check, so this works after the pin.
- The top-up needs Demo USDC in the resolver's wallet. If it is short, alert and retry. Never pay a holder twice.

## Acceptance

- [x] A test stops the Crank through the closing lookback, restarts it more than 30 s after the pin, and the market ends in a Split
- [x] The same test with 20 or more Samples and every slice filled, but no finalize, ends in the real YES or NO
- [x] A missed opening Reading also reaches a defined end, and the test says which
- [x] The app shows "Split: too few Samples", and the Check agrees
- [x] On Devnet, market `17979414330001` settles this way. Its closing Reading is `ERGeWzVeSRNsQQA1ifVVz4qB9dwykQrRho4MJHpYwX6g`, with 0 Samples. The Trader `F1NqKzJtMYQoyVSsSvUQMef6okwSNkdw8bDXAqpnhP3S` holds 10.451584 YES there. If the shares were redeemed first (ticket 33), use another market

## Progress, 2026-12-23

Built and reviewed on `ticket/31`. Settled on Devnet the same day: see the Resolution.

- **Where the signed price comes from:** not Pyth's API. Hermes and Benchmarks have needed a key since 2026-08-26, and plans with API access start at about $119 a month (pyth.network/pricing, 2026-12-23). Instead the Crank reads the sponsored feed's own update back from Solana's transaction history: the VAA from one transaction, the price message from the next. It posts it, finalizes and closes both accounts, for transaction fees only. `CRANK_READ_RPC` must still hold the history from around the pin.
- **Checked on Devnet, read only:** a usable update was found for the pin of `17979414330001`, published 8 s after it.
- **A missed opening Reading** ends in a Split. The market is never seeded, so nobody holds shares. An opening Reading finalized more than 2 minutes late, even with all its Samples, also opens no trading, but the market keeps its real result.
- **A short top-up** signs nothing, alerts, and pays on a later pass once the resolver is funded.
- **The Check:** proven by unit test for a Reading with no Samples, not end to end on a late-finalized market. The host needs `READINGS_RETAIN_SAMPLE_LOGS=1`.
- **Also fixed:** `decodeReading` misread every field after the market cap when there was no cap.

**Known limits**

- A Reading stores the mint's supply when it is finalized, not at the pin. For a late Above a market cap Reading, tokens burned in between could change the result. Fixing it needs a program change.
- A host killed between the two posting transactions leaves a little recoverable rent.
- The standalone keeper (`keeper-main.ts`) still exits on a short top-up. The Crank host retries.

## Resolution

A Crank that was down at a pin finishes the Reading when it is back, and the market ends normally. Proven on Devnet on 2026-12-23 with market `17979414330001`, about 21.5 hours after its end pin:

- Finalize: `3s7mosGZ3vLBt3GrjpzbTEcsJvVWbFJKDQ9pNnJE3XtKvfzecBCuxrT1bM7H1X1XyeaAzRDmeAZ3EwyuWvsZdvqJ`. The posted price was published 8 s after the pin. The Reading is thin with 0 Samples.
- Resolve: `2X7fAQ3KFbhrzw7HiksPoKyp6shVVKzaMHUSNBKTU1Dys6m4iUAhmeSVeTTkq4G7AMhxuYcA2XRpFdVhpM1DFMSQ`, a Split.
- Top-up: `3R9nkqixgd4YAhK9CL91QRnMLzgcx3FC5GPLtgpDMti1fJnz5o3yV2XamSuj3XiDQpFsPF2uwBdKsbSdaKT6GASj` paid the Trader 0.197224 Demo USDC for the 0.394449 YES left after [ticket 33](33-redeem-pairs.md).
- The hosted app shows "Split: too few Samples", and its Check says "Report matches the Readings".

Host b led at first, but its only read RPC, the public Devnet one, answered 429, so it could not settle. Stopping it let host a, on Helius, take over and settle. [Ticket 30](30-always-on-crank-host.md) carries that weakness.
