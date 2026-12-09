import { createHash } from "node:crypto";
import { base58, positionOwnerAt } from "./base58.ts";
import { wsProgramFeed } from "./ws-feed.ts";
import { loadSlateConfig, loadTeamRegistry } from "./config.ts";
import { accountEligibility } from "./account-client.ts";
import { JupiterClient } from "./jupiter.ts";
import { SlateService } from "./service.ts";

const config = loadSlateConfig();
const positions = "3ZZuTbwC6aJbvteyVxXUS7gtFYdf7AuXeitx6VyvjvUp";
const markets = process.env.SLATE_PREDICT_PROGRAM;
const readings = process.env.SLATE_READINGS_PROGRAM;
const jupiterWs = process.env.SLATE_JUPITER_WS;
const predictWs = process.env.SLATE_PREDICT_WS;
const readingsWs = process.env.SLATE_READINGS_WS;
const position = [0xaa, 0xbc, 0x8f, 0xe4, 0x7a, 0x40, 0xf7, 0xd0];
const ownerAt = positionOwnerAt(8);
const filter = (name: string) => [{ memcmp: { offset: 0, bytes: base58(createHash("sha256").update(`account:${name}`).digest().subarray(0, 8)) } }];
const chain = markets && readings && jupiterWs && predictWs && readingsWs
  ? {
      programs: { positions, markets, readings },
      // Positions and settlement results share the Jupiter program; filter their discriminators locally.
      feed: {
        subscribe: (program: string, handlers: import("./chain-hub.ts").FeedHandlers) => {
          if (program === markets) return wsProgramFeed(predictWs, undefined, filter("Market")).subscribe(program, handlers);
          if (program === readings) return wsProgramFeed(readingsWs, undefined, filter("Reading")).subscribe(program, handlers);
          return wsProgramFeed(jupiterWs).subscribe(program, handlers);
        },
      },
      ownerOf: (data: Uint8Array) => data.length === 204 && position.every((byte, i) => data[i] === byte) ? ownerAt(data) : null,
    }
  : undefined;
const service = new SlateService({
  jupiter: new JupiterClient({
    baseUrl: process.env.JUPITER_BASE_URL ?? "https://api.jup.ag/prediction/v1",
    apiKey: process.env.JUPITER_API_KEY, // without a key Jupiter allows about 0.5 requests per second
    timeoutMs: config.requestTimeoutMs,
    maxRps: Number(process.env.JUPITER_MAX_RPS ?? (process.env.JUPITER_API_KEY ? 1 : 0.5)), // set to the plan: Free 1, Developer 10
  }),
  config,
  registry: loadTeamRegistry(),
  chain,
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
