import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

export type Account = { id: string; wallet: string; privyUserId?: string; follows: string[]; createdAt: number; ofac?: boolean };
export type Session = { accountId: string; expiresAt: number };
export type Ack = { wallet: string; kind: "stream" | "game"; at: number; country: string };
export type Data = { accounts: Record<string, Account>; sessions: Record<string, Session>; acks: Ack[] };
export type Store = { data: Data; save(): void };

const empty = (): Data => ({ accounts: {}, sessions: {}, acks: [] });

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
