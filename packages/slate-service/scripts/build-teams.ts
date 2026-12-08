/** Build config/teams.json from Jupiter's football events, then apply config/teams.overrides.json. */
import { writeFileSync } from "node:fs";
import { loadSlateConfig, loadTeamOverrides } from "../src/config.ts";
import { JupiterClient, type JupEvent } from "../src/jupiter.ts";
import { buildRegistry } from "../src/teams.ts";

const cfg = loadSlateConfig();
const jupiter = new JupiterClient({
  baseUrl: process.env.JUPITER_BASE_URL ?? "https://api.jup.ag/prediction/v1",
  apiKey: process.env.JUPITER_API_KEY,
  timeoutMs: cfg.requestTimeoutMs * 3,
});
const pause = process.env.JUPITER_API_KEY ? 0 : 2200;
const events: JupEvent[] = [];
for (const l of cfg.leagues) {
  for (let p = 0; p < cfg.listMaxPages; p++) {
    const r = await jupiter.eventsPage(null, p, l.slug);
    events.push(...r.events);
    if (pause) await new Promise(res => setTimeout(res, pause));
    if (!r.hasNext) break;
  }
}
const { registry, clashes } = buildRegistry(events, cfg, loadTeamOverrides());
writeFileSync(new URL("../config/teams.json", import.meta.url), JSON.stringify(registry, null, 2) + "\n");
console.log(`${registry.teams.length} teams from ${events.length} events`);
for (const c of clashes) console.warn(`CLASH ${c.league}/${c.abbr}: ${c.names.join(" | ")}. Fix in config/teams.overrides.json (rename).`);
