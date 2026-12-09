import type { PrivyVerifier } from "./account.ts";

/** The slice of `@privy-io/node`'s PrivyClient we use. */
export type PrivyLike = {
  utils(): { auth(): { verifyAccessToken(a: { access_token: string }): Promise<{ userId: string }> } };
  users(): { _get(id: string): Promise<{ linked_accounts: Array<Record<string, unknown>> }> };
};

export const privyVerifier =
  (client: PrivyLike): PrivyVerifier =>
  async accessToken => {
    const { userId } = await client.utils().auth().verifyAccessToken({ access_token: accessToken });
    const user = await client.users()._get(userId);
    const w = user.linked_accounts.find(a => a.type === "wallet" && a.chain_type === "solana" && a.wallet_client_type === "privy");
    if (!w || typeof w.address !== "string") throw new Error("No embedded Solana wallet yet");
    return { userId, address: w.address };
  };
