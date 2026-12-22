/**
 * The operator's command: opens a synthetic Up or down market on Devnet through the Streamer service's loopback trigger.
 * Run it where that service runs:
 *   docker compose exec streamer yarn workspace @flashstep/crank-service synthetic:open --mint <mint> --coin <ticker> --window 15
 */
import { parseArgs } from "node:util";
import { type SyntheticResult, syntheticPort } from "./synthetic.ts";

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

const port = syntheticPort(process.env);
const args = () => {
  try {
    return parseArgs({ options: { mint: { type: "string" }, coin: { type: "string" }, window: { type: "string" } } }).values;
  } catch (e) {
    return fail((e as Error).message);
  }
};
const { mint, coin, window } = args();
if (!mint || !coin || !window) fail("Usage: synthetic:open --mint <mint> --coin <ticker> --window <5|15>");

const response = await fetch(`http://127.0.0.1:${port}/open`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ mint, coin, window: Number(window) }),
}).catch(() => fail(`Nothing answers on 127.0.0.1:${port}. The synthetic Streamer is off unless the Streamer service has SYNTHETIC_STREAMER=devnet.`));
const result = (await response.json()) as SyntheticResult | { error: string };
if (!("opened" in result)) fail(result.error);
else if (!result.opened) fail(result.message);
else console.log(JSON.stringify(result));
