# 34: The vault can be a few micro-USDC short, which blocks the last claim

**Source:** random solvency test failure in `just check`, 2026-12-23. [Ticket 21](21-the-predict-fork-settled-from-readings.md) (the fork and its solvency test).

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Assignee:** none

**Skills:** use TDD. Read `programs/anchor.md`, `security.md` and `testing.md` in the `solana-dev` references.

**Why:** after some trade sequences, `predict_fork` owes slightly more than its vault holds. `claim_winnings` refuses any payout the vault cannot fully cover (`InsufficientVault`, 6015), so the last holder to claim gets nothing until someone tops up the vault. This must be fixed before real money.

**What to build:** the vault always covers every claim, for every Outcome, whatever the order of trades and claims.

## What is known

- Reproduced at a4d34e8 with `payouts_never_exceed_the_vault_under_any_outcome` in `programs/predict_fork/tests/solvency.rs`. The test draws 24 random cases a run, so it usually passes.
- **Size:** 1 to 75 micro-USDC short in the cases seen, all related cases from shrinking one failure. That is not an upper bound.
- **Example:** vault 211,627,886; YES supply 211,628,044; NO supply 211,627,880; owed on a Split 211,627,961; short 75. In the shrunk case the blocked claim is 76,518,149 YES, about $38.26.
- **After every trade the vault still covered the larger supply.** The excess YES was there after settlement and the LP's `claim_lp_residuals`, which mints shares. That points at rounding in the accrued residuals or the entry-side surplus, but the cause is not traced.
- **Not tested:** an Up Outcome. The YES supply above also exceeds the vault, by 158, so a YES win is probably short too. Nor was the deployed Predict program (`pm_amm`) tested.

## Work

- Commit the failing case first. Save this line as `programs/predict_fork/tests/solvency.proptest-regressions`, and see the test fail:

```
cc 4734436cb0500b07e3e491b95baee9ffe7305db1b6b8e00e78aa6e08ab4ab6c8 # shrinks to ops = [Op { actor: 0, kind: 0, amt: 1, dt: 10 }, Op { actor: 0, kind: 0, amt: 1, dt: 26 }, Op { actor: 2, kind: 0, amt: 207, dt: 10 }, Op { actor: 0, kind: 0, amt: 31, dt: 14 }, Op { actor: 1, kind: 1, amt: 55, dt: 25 }, Op { actor: 1, kind: 2, amt: 256, dt: 13 }, Op { actor: 1, kind: 2, amt: 100, dt: 11 }, Op { actor: 0, kind: 5, amt: 288, dt: 26 }, Op { actor: 1, kind: 3, amt: 107, dt: 15 }, Op { actor: 1, kind: 7, amt: 254, dt: 29 }, Op { actor: 0, kind: 1, amt: 261, dt: 24 }, Op { actor: 2, kind: 0, amt: 221, dt: 26 }, Op { actor: 1, kind: 0, amt: 122, dt: 5 }, Op { actor: 0, kind: 0, amt: 202, dt: 27 }, Op { actor: 1, kind: 0, amt: 248, dt: 29 }, Op { actor: 2, kind: 0, amt: 191, dt: 1 }, Op { actor: 1, kind: 4, amt: 73, dt: 17 }], outcome = 2
```

- Add a deterministic test of the same sequence for all three Outcomes.
- Find where the shares and the vault part ways, and fix it there. Round in the vault's favour.
- Do not fix it by loosening the test, or by silently paying the last holder less.
- Check whether other paths that mint shares or pay out of the vault round the same way, including the LP Vault's.

## Acceptance

- [ ] The saved case passes for Yes, No and Split
- [ ] After LP residuals are claimed, the vault covers every remaining claim, checked in the random test
- [ ] The random test passes with at least 1,000 cases (raise `cases` in the test for that run; it is hard-coded to 24), and the number run is recorded here
- [ ] The cause is written here, with whether the deployed Predict program shares it
- [ ] `just check` passes
