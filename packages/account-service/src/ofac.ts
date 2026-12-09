import { readFileSync } from "node:fs";

/** The OFAC SDN list's Solana addresses, from `config/ofac-sdn-solana.json` (built by `scripts/build-ofac.ts`). */
export function loadSanctionedSolana(path = new URL("../config/ofac-sdn-solana.json", import.meta.url)): (address: string) => boolean {
  const { addresses } = JSON.parse(readFileSync(path, "utf8")) as { addresses: string[] };
  const set = new Set(addresses);
  return a => set.has(a);
}

/** Digital Currency Address - SOL entries in the SDN CSV's remarks column. */
export const solanaAddressesFromSdn = (csv: string): string[] => [
  ...new Set([...csv.matchAll(/Digital Currency Address - SOL ([1-9A-HJ-NP-Za-km-z]{32,44})/g)].map(m => m[1]!)),
];
