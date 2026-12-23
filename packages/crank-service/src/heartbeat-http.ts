/**
 * The heartbeat board both hosts write to and the app reads (`GET /crank-status`, CORS-open to the app origin).
 * Run it somewhere that is neither Crank host (for example beside the Slate service), so one host dying doesn't take it down.
 */
import { createServer, type Server } from "node:http";
import { type HeartbeatStatus, type HeartbeatStore, memoryHeartbeatStore } from "./heartbeat.ts";

export async function startHeartbeatServer(c: { port: number; secret: string; allowedOrigin: string }): Promise<Server> {
  const store = memoryHeartbeatStore();
  const server = createServer(async (req, res) => {
    const cors = { "access-control-allow-origin": c.allowedOrigin, "access-control-allow-headers": "content-type", "cache-control": "no-store" };
    if (req.method === "OPTIONS") return void res.writeHead(204, cors).end();
    if (req.method === "GET" && req.url === "/crank-status") {
      res.writeHead(200, { ...cors, "content-type": "application/json" }).end(JSON.stringify(await store.read()));
      return;
    }
    if (req.method === "POST" && req.url === "/heartbeat") {
      if (req.headers.authorization !== `Bearer ${c.secret}`) return void res.writeHead(401, cors).end();
      let body = "";
      for await (const chunk of req) body += chunk;
      try {
        const { host, at, leading, well } = JSON.parse(body) as { host: string; at: number; leading: boolean; well?: boolean };
        if (typeof host !== "string" || !Number.isFinite(at)) throw new Error("bad body");
        await store.write(host, at, leading === true, well !== false);
        return void res.writeHead(204, cors).end();
      } catch {
        return void res.writeHead(400, cors).end();
      }
    }
    res.writeHead(404, cors).end();
  });
  await new Promise<void>(r => server.listen(c.port, r));
  return server;
}

export function httpHeartbeatStore(baseUrl: string, secret: string): HeartbeatStore {
  return {
    async read(): Promise<HeartbeatStatus> {
      const r = await fetch(`${baseUrl}/crank-status`);
      if (!r.ok) throw new Error(`heartbeat board answered ${r.status}`);
      return (await r.json()) as HeartbeatStatus;
    },
    async write(host, at, leading, well = true) {
      const r = await fetch(`${baseUrl}/heartbeat`, {
        method: "POST",
        headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
        body: JSON.stringify({ host, at, leading, well }),
      });
      if (!r.ok) throw new Error(`heartbeat board answered ${r.status}`);
    },
  };
}
