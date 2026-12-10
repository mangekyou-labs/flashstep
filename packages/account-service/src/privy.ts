import type { VerifyAccessTokenResponse } from "@privy-io/node";
import type { PrivyVerifier } from "./account.ts";

type LinkedAccount = {
  type: string;
  chain_type?: string;
  wallet_client_type?: string;
  address?: string;
};

type PrivyLike = {
  utils(): { auth(): { verifyAccessToken(accessToken: string): Promise<Pick<VerifyAccessTokenResponse, "user_id">> } };
  users(): { _get(id: string): Promise<{ linked_accounts: LinkedAccount[] }> };
};

export const privyVerifier =
  (client: PrivyLike): PrivyVerifier =>
  async accessToken => {
    const { user_id: userId } = await client.utils().auth().verifyAccessToken(accessToken);
    const user = await client.users()._get(userId);
    const w = user.linked_accounts.find(a => a.type === "wallet" && a.chain_type === "solana" && a.wallet_client_type === "privy");
    if (!w || typeof w.address !== "string") throw new Error("No embedded Solana wallet yet");
    return { userId, address: w.address };
  };
