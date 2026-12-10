import { type Address, address, isAddress } from "@solana/kit";
import { STREAM_TRADE_COMPUTE_UNITS } from "@flashstep/predict-client";
import type { BudgetLimits } from "./budget.ts";

export type Env = Record<string, string | undefined>;

export type Config = {
  port: number;
  koraUrl: string;
  koraApiKey?: string;
  /** The Kora fee payer the operator expects. Required: the gateway never trusts the first payer Kora reports. */
  payer: Address;
  /** Privy app whose identity tokens the gateway accepts. */
  privyAppId: string;
  /** Privy's public (ES256, PEM) verification key for that app. The app secret is never needed here. */
  privyVerificationKey: string;
  allowedOrigins: string[];
  collateralMint: Address;
  jobsFile: string;
  devnetRpc: string;
  authorities: Address[];
  maxComputeUnits: number;
  claimGraceSecs: number;
  allowMemo: boolean;
  budget: BudgetLimits;
};

const list = (v: string | undefined) => (v ?? "").split(",").map(s => s.trim()).filter(Boolean);

function need(env: Env, name: string) {
  const v = env[name]?.trim();
  if (!v) throw new Error(`${name} is required`);
  return v;
}

function addr(name: string, v: string): Address {
  if (!isAddress(v)) throw new Error(`${name} must be a Solana address`);
  return address(v);
}

function int(env: Env, name: string, fallback: number) {
  const v = env[name]?.trim();
  if (!v) return fallback;
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error(`${name} must be a positive integer`);
  return n;
}

export function loadConfig(env: Env): Config {
  const origins = list(env.ALLOWED_ORIGINS);
  if (!origins.length) throw new Error("ALLOWED_ORIGINS is required");
  for (const o of origins) {
    if (!/^https?:\/\/[^/*]+$/.test(o)) throw new Error(`ALLOWED_ORIGINS must list exact origins such as https://game.example, not "${o}"`);
  }
  const authorities = list(env.MARKET_AUTHORITIES);
  if (!authorities.length) throw new Error("MARKET_AUTHORITIES is required");
  return {
    port: int(env, "PORT", 8090),
    koraUrl: env.KORA_URL?.trim() || "http://127.0.0.1:8080",
    koraApiKey: env.KORA_API_KEY?.trim() || undefined,
    payer: addr("KORA_PAYER", need(env, "KORA_PAYER")),
    privyAppId: need(env, "PRIVY_APP_ID"),
    privyVerificationKey: need(env, "PRIVY_VERIFICATION_KEY"),
    allowedOrigins: origins,
    collateralMint: addr("DEMO_MINT", need(env, "DEMO_MINT")),
    jobsFile: need(env, "JOBS_FILE"),
    devnetRpc: env.DEVNET_RPC?.trim() || "https://api.devnet.solana.com",
    authorities: authorities.map(a => addr("MARKET_AUTHORITIES", a)),
    maxComputeUnits: int(env, "MAX_COMPUTE_UNITS", STREAM_TRADE_COMPUTE_UNITS),
    claimGraceSecs: int(env, "CLAIM_GRACE_SECS", 86_400),
    allowMemo: env.ALLOW_PRIVY_MEMO === "1" || env.ALLOW_PRIVY_MEMO === "true",
    budget: {
      perWalletTxs: int(env, "WALLET_TXS", 20),
      demoTxs: int(env, "DEMO_TXS", 2_000),
      demoLamports: BigInt(int(env, "DEMO_LAMPORTS", 5_000_000_000)),
      perWalletAtas: int(env, "WALLET_ATAS", 10),
      windowSecs: int(env, "BUDGET_WINDOW_SECS", 3_600),
    },
  };
}
