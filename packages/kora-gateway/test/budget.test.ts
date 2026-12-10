import { describe, expect, it } from "vitest";
import { createBudget } from "../src/budget.ts";

const limits = { perWalletTxs: 2, demoTxs: 3, demoLamports: 10n, perWalletAtas: 4, windowSecs: 60 };

describe("sponsorship budgets", () => {
  it("limits each wallet within the window and frees it afterwards", () => {
    let now = 0;
    const b = createBudget(limits, () => now);
    expect(b.reserve("a", 1n).ok).toBe(true);
    expect(b.reserve("a", 1n).ok).toBe(true);
    expect(b.reserve("a", 1n)).toMatchObject({ ok: false, reason: expect.stringContaining("wallet") });
    expect(b.reserve("b", 1n).ok).toBe(true);
    now = 61;
    expect(b.reserve("a", 1n).ok).toBe(true);
  });

  it("limits the whole demo by transactions and by lamports", () => {
    const b = createBudget({ ...limits, perWalletTxs: 9 }, () => 0);
    expect(b.reserve("a", 4n).ok).toBe(true);
    expect(b.reserve("b", 7n)).toMatchObject({ ok: false, reason: expect.stringContaining("lamports") });
    expect(b.reserve("b", 6n).ok).toBe(true);
    expect(b.reserve("c", 0n).ok).toBe(true);
    expect(b.reserve("d", 0n)).toMatchObject({ ok: false, reason: expect.stringContaining("demo") });
  });

  it("gives the allowance back when Kora does not sign", () => {
    const b = createBudget({ ...limits, perWalletTxs: 1 }, () => 0);
    const r = b.reserve("a", 5n);
    if (!r.ok) throw new Error("expected a reservation");
    expect(b.reserve("a", 5n).ok).toBe(false);
    r.release();
    expect(b.reserve("a", 5n).ok).toBe(true);
  });

  it("caps the token accounts the sponsor creates for one wallet within the window", () => {
    let now = 0;
    const b = createBudget({ ...limits, perWalletTxs: 9, demoTxs: 99 }, () => now);
    expect(b.reserve("a", 1n, 3).ok).toBe(true);
    expect(b.reserve("a", 1n, 2)).toMatchObject({ ok: false, reason: expect.stringContaining("token accounts") });
    expect(b.reserve("a", 1n, 1).ok).toBe(true);
    expect(b.reserve("a", 1n, 0).ok).toBe(true);
    expect(b.reserve("b", 1n, 4).ok).toBe(true);
    now = 61;
    expect(b.reserve("a", 1n, 4).ok).toBe(true);
  });

  it("gives back the token accounts of a released reservation", () => {
    const b = createBudget({ ...limits, perWalletTxs: 9 }, () => 0);
    const r = b.reserve("a", 1n, 4);
    if (!r.ok) throw new Error("expected a reservation");
    r.release();
    expect(b.reserve("a", 1n, 4).ok).toBe(true);
  });
});
