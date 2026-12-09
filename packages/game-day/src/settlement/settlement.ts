/** The How things settle page: About settlement (who holds power) and the Known risks. Public, no wallet needed. */
import { JUPITER_PREDICTION_PROGRAM } from "~/games/market-result";

/** The spec's Known risks, in its order. */
export const KNOWN_RISKS = [
  "Jupiter's Prediction API is in beta, so a Game falls back to read-only or hides.",
  "Games are settled by trusting Polymarket and Jupiter's result-writing key, and Jupiter's program is upgradeable.",
  "Predict is unaudited, with a one-key upgrade authority.",
  "Our Crank reports Stream results in phase 1. Each report is checkable, but a wrong report can't be undone.",
  "Rights to display scores and cache Jupiter data are unconfirmed, and so is coverage of Polymarket-sourced data under Polymarket's Terms.",
  "Stream markets with an LP vault likely match the facts of the CFTC's 2022 Polymarket order, so there is no real-money Stream market and no public LP deposits without a legal opinion.",
  "The IP block can be evaded, and there is no KYC.",
  "Vietnam's local law bans online betting.",
] as const;

export type SettlementConfig = {
  readingsProgram?: string;
  predictProgram?: string;
  upgradeAuthorities?: { readings?: string; predict?: string };
  crankKeys?: string[];
};

const NOT_YET = "Not published yet";

export function aboutSettlement(c: SettlementConfig) {
  return {
    programs: [
      { name: "Jupiter Prediction (Games)", id: JUPITER_PREDICTION_PROGRAM, upgradeAuthority: "Held by Jupiter. The program is upgradeable." },
      { name: "Predict (Streams)", id: c.predictProgram ?? NOT_YET, upgradeAuthority: c.upgradeAuthorities?.predict ?? NOT_YET },
      { name: "Readings", id: c.readingsProgram ?? NOT_YET, upgradeAuthority: c.upgradeAuthorities?.readings ?? NOT_YET },
    ],
    crankKeys: c.crankKeys ?? [],
    crankNote: c.crankKeys?.length ? "These keys report Stream results and open markets in phase 1." : NOT_YET,
  };
}

/** Read from the build's public env. Every value is optional until launch. */
export function settlementConfigFromEnv(env: Record<string, string | undefined>): SettlementConfig {
  const list = (v?: string) => v?.split(",").map(s => s.trim()).filter(Boolean);
  return {
    readingsProgram: env.NEXT_PUBLIC_READINGS_PROGRAM,
    predictProgram: env.NEXT_PUBLIC_PREDICT_PROGRAM,
    upgradeAuthorities: { readings: env.NEXT_PUBLIC_READINGS_UPGRADE_AUTHORITY, predict: env.NEXT_PUBLIC_PREDICT_UPGRADE_AUTHORITY },
    crankKeys: list(env.NEXT_PUBLIC_CRANK_KEYS),
  };
}
