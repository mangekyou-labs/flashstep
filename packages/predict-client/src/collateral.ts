import { type Address, address, isAddress } from "@solana/kit";

/** The Demo USDC the public Predict faucet (`pm-amm.xyz`) mints on devnet. */
export const FAUCET_DEMO_MINT = address("8m8VRDdvuxE4MQZBX8RqKMpuwqBYTQiME7n85Mw73j6A");

/** Parses the configured Demo USDC mint. Missing or malformed values throw, so nothing trades against a guessed mint. */
export function collateralMintFromEnv(raw: string | undefined): Address {
  const value = raw?.trim();
  if (!value || !isAddress(value)) throw new Error("The collateral mint is not configured: set it to a valid Solana address.");
  return value;
}
