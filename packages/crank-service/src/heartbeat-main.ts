/** The heartbeat board. Env: PORT (default 3300), CRANK_HEARTBEAT_SECRET, CRANK_ALLOWED_ORIGIN (the app's origin). Run it off both Crank hosts. */
import { startHeartbeatServer } from "./heartbeat-http.ts";

const need = (k: string) => process.env[k] ?? (() => { throw new Error(`${k} is not set`); })();
const s = await startHeartbeatServer({ port: Number(process.env.PORT ?? 3300), secret: need("CRANK_HEARTBEAT_SECRET"), allowedOrigin: need("CRANK_ALLOWED_ORIGIN") });
console.log(JSON.stringify({ heartbeatBoard: "listening", address: s.address() }));
