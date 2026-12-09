import { loadSlateConfig, loadTeamRegistry } from "./config.ts";
import { accountEligibility } from "./account-client.ts";
import { JupiterClient } from "./jupiter.ts";
import { SlateService } from "./service.ts";

const config = loadSlateConfig();
const service = new SlateService({
  jupiter: new JupiterClient({
    baseUrl: process.env.JUPITER_BASE_URL ?? "https://api.jup.ag/prediction/v1",
    apiKey: process.env.JUPITER_API_KEY, // without a key Jupiter allows about 0.5 requests per second
    timeoutMs: config.requestTimeoutMs,
    maxRps: Number(process.env.JUPITER_MAX_RPS ?? (process.env.JUPITER_API_KEY ? 1 : 0.5)), // set to the plan: Free 1, Developer 10
  }),
  config,
  registry: loadTeamRegistry(),
  allowedOrigin: process.env.SLATE_ALLOWED_ORIGIN,
  // Game orders need the account service (session, OFAC result, declaration). Without it there are no /game routes.
  orders: process.env.ACCOUNT_URL
    ? { apiKey: process.env.JUPITER_API_KEY, baseUrl: process.env.JUPITER_BASE_URL, eligibility: accountEligibility(process.env.ACCOUNT_URL) }
    : undefined,
});
const port = await service.listen(Number(process.env.PORT ?? 3200));
console.log(`Slate service on :${port}${process.env.JUPITER_API_KEY ? "" : " (no JUPITER_API_KEY: keyless rate limit)"}`);
void service.tick();
setInterval(() => void service.tick(), 1000);
