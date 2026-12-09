/** Refreshes config/ofac-sdn-solana.json from Treasury's public SDN CSV. Run before launch and on a schedule: `node scripts/build-ofac.ts`. */
import { writeFileSync } from "node:fs";
import { solanaAddressesFromSdn } from "../src/ofac.ts";

const URL_ = "https://www.treasury.gov/ofac/downloads/sdn.csv";
const csv = await (await fetch(URL_)).text();
const addresses = solanaAddressesFromSdn(csv);
if (!addresses.length) throw new Error("No SOL addresses found: the SDN format may have changed");
writeFileSync(new URL("../config/ofac-sdn-solana.json", import.meta.url), JSON.stringify({ source: URL_, generatedAt: new Date().toISOString().slice(0, 10), addresses }, null, 2) + "\n");
console.log(`${addresses.length} Solana addresses`);
