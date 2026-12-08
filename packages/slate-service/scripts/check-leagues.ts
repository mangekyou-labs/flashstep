/** Build-time check: every allowlisted league slug must exist in Jupiter's API. Set SLATE_SKIP_LEAGUE_CHECK=1 to skip (offline). */
import { loadSlateConfig } from "../src/config.ts";
import { JupiterClient } from "../src/jupiter.ts";
import { checkLeagues } from "../src/leagues.ts";

if (process.env.SLATE_SKIP_LEAGUE_CHECK === "1") {
  console.log("League check skipped");
  process.exit(0);
}
const cfg = loadSlateConfig();
const jupiter = new JupiterClient({
  baseUrl: process.env.JUPITER_BASE_URL ?? "https://api.jup.ag/prediction/v1",
  apiKey: process.env.JUPITER_API_KEY,
  timeoutMs: cfg.requestTimeoutMs * 3,
});
// Keyless Jupiter allows about 0.5 requests per second, so pause between slugs.
const results = await checkLeagues(jupiter, cfg, process.env.JUPITER_API_KEY ? 0 : 2200);
for (const r of results) console.log(`${r.found ? "ok     " : "MISSING"} ${r.slug.padEnd(6)} config "${r.configuredName}" api "${r.apiName ?? "-"}"`);
if (results.some(r => !r.found)) {
  console.error("Fix config/slate.json: some league slugs are not in Jupiter's API.");
  process.exit(1);
}
