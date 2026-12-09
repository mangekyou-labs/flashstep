/**
 * The Streamer console's endpoint on the Crank. Every write carries a message the Streamer's wallet signed;
 * the desk checks it. Reads are public and never include a Stream's one-time code.
 *   POST /streams              { wallet, message, signature }  register (message from buildRegisterMessage)
 *   POST /streams/:id/verify   {}                              re-check the code or the Pump.fun creator
 *   POST /open                 { wallet, message, signature }  ask for a market (message from buildOpenMessage)
 *   GET  /streams                                              { streams: [...] } with open markets
 */
import { createServer, type Server } from "node:http";
import type { StreamDesk, StreamRecord } from "./streams.ts";

const publicView = (desk: StreamDesk, s: StreamRecord) => {
  const { code: _code, ...rest } = s;
  return { ...rest, openMarkets: desk.openMarkets(s.id) };
};

export async function startStreamerServer(c: { port: number; desk: StreamDesk; allowedOrigin: string }): Promise<Server> {
  const server = createServer(async (req, res) => {
    const cors = { "access-control-allow-origin": c.allowedOrigin, "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET, POST, OPTIONS", "cache-control": "no-store" };
    const send = (status: number, body?: unknown) => void res.writeHead(status, { ...cors, "content-type": "application/json" }).end(body === undefined ? undefined : JSON.stringify(body));
    if (req.method === "OPTIONS") return void res.writeHead(204, cors).end();
    const path = (req.url ?? "").split("?")[0];
    try {
      if (req.method === "GET" && path === "/streams") return send(200, { streams: c.desk.list().map(s => publicView(c.desk, s)) });
      if (req.method === "POST") {
        let raw = "";
        for await (const chunk of req) {
          raw += chunk;
          if (raw.length > 8192) return send(413, { error: "too large" });
        }
        let body: Record<string, unknown>;
        try {
          body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        } catch {
          return send(400, { error: "bad json" });
        }
        const signed = typeof body.wallet === "string" && typeof body.message === "string" && typeof body.signature === "string";
        if (path === "/streams") {
          if (!signed) return send(400, { error: "wallet, message and signature are required" });
          const r = await c.desk.registerSigned(body as { wallet: string; message: string; signature: string });
          return r.registered ? send(201, r) : send(409, r);
        }
        if (path === "/open") {
          if (!signed) return send(400, { error: "wallet, message and signature are required" });
          const r = await c.desk.request(body as { wallet: string; message: string; signature: string });
          return send(r.opened ? 200 : 409, r);
        }
        const m = /^\/streams\/([\w-]+)\/verify$/.exec(path);
        if (m) return send(200, await c.desk.verify(m[1]));
      }
      send(404, { error: "not found" });
    } catch (e) {
      send(500, { error: String((e as Error).message) });
    }
  });
  await new Promise<void>(r => server.listen(c.port, r));
  return server;
}
