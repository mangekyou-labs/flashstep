type WalletSetupRequest = {
  userId: string | null;
  createWallet: (() => Promise<unknown>) | null;
  retry?: boolean;
};

/** Tracks creation for the current Privy session and ignores completions from older sessions. */
export function createWalletSetup(reportFailure: (userId: string | null) => void) {
  let session: { userId: string; status: "idle" | "started" | "failed" } | null = null;

  return async ({ userId, createWallet, retry }: WalletSetupRequest): Promise<void> => {
    if ((session?.userId ?? null) !== userId) {
      session = userId === null ? null : { userId, status: "idle" };
      reportFailure(null);
    }
    const current = session;
    if (!current || !createWallet) return;
    if (current.status !== "idle" && !(retry && current.status === "failed")) return;

    if (current.status === "failed") reportFailure(null);
    current.status = "started";
    try {
      await createWallet();
    } catch {
      if (session !== current) return;
      current.status = "failed";
      reportFailure(current.userId);
    }
  };
}
