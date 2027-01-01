import { createServer } from "node:http";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

// This service has no wallet, RPC client, persistent state or arbitrary work input.
export function createHost(host, token, workMs = 75000) {
  if (!["a", "b"].includes(host) || !/^[\w-]{32,128}$/.test(token)
    || !Number.isInteger(workMs) || workMs < 1 || workMs > 75000) throw new Error("Invalid probe configuration");
  const boot = randomUUID();
  const expected = Buffer.from("Bearer " + token);
  const seen = new Map();
  let active = 0;
  return createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/healthz") return res.end("ok");
    const auth = Buffer.from(req.headers.authorization || "");
    if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) return res.writeHead(401).end();
    const match = /^\/probe\/([ab])\/([\w-]{1,64})\/([123])\/([123])\/(\d{13})$/.exec(req.url);
    if (req.method !== "POST" || match?.[1] !== host) return res.writeHead(404).end();
    const [, , job, round, attempt, expiry] = match;
    const received = Date.now();
    const key = [job, round, attempt].join("/");
    for (const [id, until] of seen) if (until <= received) seen.delete(id);
    if (+expiry <= received || +expiry > received + 190000 || seen.has(key)) return res.writeHead(409).end();
    if (active >= 3 || seen.size >= 32) return res.writeHead(429).end();
    seen.set(key, +expiry);
    const concurrent = ++active;
    const start = process.cpuUsage();
    await sleep(workMs);
    active--;
    const cpu = process.cpuUsage(start);
    const report = {
      host, job, round: +round, attempt: +attempt, boot, concurrent, received,
      work_ms: Date.now() - received, rss_bytes: process.memoryUsage.rss(),
      cpu_us: cpu.user + cpu.system,
    };
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(report));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { HOST_ID, HOST_TOKEN, PORT, WORK_MS } = process.env;
  createHost(HOST_ID, HOST_TOKEN, Number(WORK_MS ?? 75000)).listen(Number(PORT || 10000), process.env.BIND_ADDRESS ?? "127.0.0.1");
}
