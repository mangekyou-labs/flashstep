import type { Recap } from "./history.ts";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

export type PriceAlert = { id: string; kind: "game" | "market"; targetId: string; result?: "home" | "draw" | "away"; side?: "YES" | "NO"; cents: number; dir: "above" | "below" };
/** Alerts are off until the Trader turns them on: no settlement notices and no price rules. */
export type AlertPrefs = { settle: boolean; prices: PriceAlert[] };
export type Account = { id: string; wallet: string; privyUserId?: string; follows: string[]; createdAt: number; ofac?: boolean; alerts?: AlertPrefs };
export type Session = { accountId: string; expiresAt: number };
export type Ack = { wallet: string; kind: "stream" | "game"; at: number; country: string };
export type Referral = { streamer: string; marketId: string };
export type Attribution = Referral & { touchedAt: number };
export type Data = { accounts: Record<string, Account>; sessions: Record<string, Session>; acks: Ack[]; attributions: Record<string, Attribution>; sharedRecaps: Record<string, Recap> };
export type Store = { data: Data; save(): void };

const empty = (): Data => ({ accounts: {}, sessions: {}, acks: [], attributions: {}, sharedRecaps: {} });

export const createMemoryStore = (): Store => ({ data: empty(), save() {} });

/** A JSON file, written whole on each change. Enough for one process; swap for a database before real scale. */
export function createFileStore(path: string): Store {
  const data: Data = existsSync(path) ? { ...empty(), ...(JSON.parse(readFileSync(path, "utf8")) as Data) } : empty();
  return {
    data,
    save() {
      writeFileSync(`${path}.tmp`, JSON.stringify(data));
      renameSync(`${path}.tmp`, path);
    },
  };
}
