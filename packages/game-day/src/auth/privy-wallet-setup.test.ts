import { describe, expect, it, vi } from "vitest";
import { createWalletSetup } from "./privy-wallet-setup";

describe("Privy wallet setup", () => {
  it("reports failed setup and creates again only when the Trader retries", async () => {
    const reportFailure = vi.fn();
    const setup = createWalletSetup(reportFailure);
    const createWallet = vi.fn().mockRejectedValueOnce(new Error("Privy unavailable")).mockResolvedValue(undefined);
    const trader = { userId: "trader", createWallet };

    await setup(trader);
    expect(reportFailure).toHaveBeenLastCalledWith("trader");
    await setup(trader);
    expect(createWallet).toHaveBeenCalledTimes(1);
    await setup({ ...trader, retry: true });
    expect(createWallet).toHaveBeenCalledTimes(2);
    expect(reportFailure).toHaveBeenLastCalledWith(null);
  });

  it("creates a wallet for a different Trader after logout", async () => {
    const setup = createWalletSetup(vi.fn());
    const createWallet = vi.fn().mockResolvedValue(undefined);
    await setup({ userId: "first", createWallet });
    await setup({ userId: null, createWallet: null });
    await setup({ userId: "second", createWallet });
    expect(createWallet).toHaveBeenCalledTimes(2);
  });

  it("ignores an old failure after the Trader signs out and signs back in", async () => {
    const reportFailure = vi.fn();
    const setup = createWalletSetup(reportFailure);
    let rejectOldWallet!: (reason: Error) => void;
    const oldWallet = new Promise<void>((_, reject) => {
      rejectOldWallet = reject;
    });
    const createWallet = vi.fn().mockReturnValueOnce(oldWallet).mockResolvedValue(undefined);
    const trader = { userId: "trader", createWallet };

    const first = setup(trader);
    await setup(trader);
    expect(createWallet).toHaveBeenCalledTimes(1);
    await setup({ userId: null, createWallet: null });
    await setup(trader);
    rejectOldWallet(new Error("Old session failed"));
    await first;

    expect(createWallet).toHaveBeenCalledTimes(2);
    expect(reportFailure).not.toHaveBeenCalledWith("trader");
  });
});
