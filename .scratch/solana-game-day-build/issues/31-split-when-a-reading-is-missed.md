# 31: End a market in a Split when a Reading was missed

**Source:** [Ticket 17](17-demo-rehearsal.md), hosted run of 2026-12-22. [Ticket 05](05-splits-the-top-up-and-the-check.md) (Splits and the top-up).

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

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

- [ ] A test stops the Crank through the closing lookback, restarts it more than 30 s after the pin, and the market ends in a Split
- [ ] The same test with 20 or more Samples and every slice filled, but no finalize, ends in the real YES or NO
- [ ] A missed opening Reading also reaches a defined end, and the test says which
- [ ] The app shows "Split: too few Samples", and the Check agrees
- [ ] On Devnet, market `17979414330001` settles this way. Its closing Reading is `ERGeWzVeSRNsQQA1ifVVz4qB9dwykQrRho4MJHpYwX6g`, with 0 Samples. The Trader `F1NqKzJtMYQoyVSsSvUQMef6okwSNkdw8bDXAqpnhP3S` holds 10.451584 YES there. If the shares were redeemed first (ticket 33), use another market
