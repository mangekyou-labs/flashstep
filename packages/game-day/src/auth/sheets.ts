import type { Intent } from "~/screen-model";
import { PREDICT_DISCLOSURE } from "~/screen-model/build";

export type Sheet = "sign-in" | "first-trade" | "deposit";

/** Intents that need an account. Sign in is asked here and nowhere else. */
const NEEDS_ACCOUNT: Intent["type"][] = ["faucet", "claim-game", "claim-market", "redeem-pairs", "first-trade", "buy", "sell", "deposit", "sell-game-position"];

export function routeIntent(i: Intent, ctx: { signedIn: boolean }): { do: "open"; sheet: Sheet } | { do: "run" } {
  if (i.type === "sign-in") return ctx.signedIn ? { do: "run" } : { do: "open", sheet: "sign-in" };
  if (!NEEDS_ACCOUNT.includes(i.type)) return { do: "run" };
  if (!ctx.signedIn) return { do: "open", sheet: "sign-in" };
  if (i.type === "deposit") return { do: "open", sheet: "deposit" };
  if (i.type === "first-trade") return { do: "open", sheet: "first-trade" };
  return { do: "run" };
}

export type FirstTradeSheet = { title: string; lines: string[]; confirm: string; ack: "stream" | "game" };

export function firstTradeSheet(kind: "stream" | "game"): FirstTradeSheet {
  return kind === "game"
    ? {
        title: "Before your first trade",
        lines: ["Real USDC. You can lose all of it.", "Prices come from Jupiter's prediction markets and can move before your order lands.", "You pay the network fee in SOL."],
        confirm: "Continue",
        ack: "game",
      }
    : { title: "Before your first trade", lines: PREDICT_DISCLOSURE.points, confirm: "I understand, continue", ack: "stream" };
}
