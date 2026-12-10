import { createServer, type IncomingMessage, type Server } from "node:http";
import { AccountService, COOKIE, REFERRAL_COOKIE } from "./account.ts";
import { createSwapProxy } from "./swap-proxy.ts";
import { privyVerifier, type PrivyLike } from "./privy.ts";
import { historyFile } from "./history.ts";
import { loadSanctionedSolana } from "./ofac.ts";
import { createFileStore, createMemoryStore, type Referral } from "./store.ts";

export type ServerDeps = { service: AccountService; allowedOrigin?: string; swap?: ReturnType<typeof createSwapProxy>; findReferral?: (marketId: string) => Promise<Referral | null> };

const readJson = async (req: IncomingMessage): Promise<Record<string, unknown>> => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<string, unknown>;
  } catch {
    return {};
  }
};

/** Edge geo header (Cloudflare or Vercel); "XX" when unknown. */
const countryOf = (req: IncomingMessage) =>
  String(req.headers["cf-ipcountry"] ?? req.headers["x-vercel-ip-country"] ?? "XX").toUpperCase();

export function createAccountServer({ service, allowedOrigin, swap, findReferral }: ServerDeps): Server {
  return createServer(async (req, res) => {
    const send = (status: number, body: unknown, setCookie?: string) => {
      res.writeHead(status, {
        "content-type": "application/json",
        "cache-control": "no-store",
        ...(allowedOrigin ? { "access-control-allow-origin": allowedOrigin, "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET, POST, PUT, OPTIONS", vary: "Origin" } : {}),
        ...(setCookie ? { "set-cookie": setCookie } : {}),
      });
      res.end(JSON.stringify(body));
    };
    if (req.method === "OPTIONS") return send(204, {});
    if (swap && (req.url ?? "").startsWith("/swap/")) {
      if (allowedOrigin) res.setHeader("access-control-allow-origin", allowedOrigin);
      if (await swap(req, res)) return;
    }
    const path = (req.url ?? "").split("?")[0];
    if (req.method === "GET" && path === "/health") return send(200, { ok: true }); // host health checks (Render, compose)
    const cookies = String(req.headers.cookie ?? "").split(/;\s*/);
    const cookie = cookies.find(c => c.startsWith(`${COOKIE}=`));
    const referralCookie = cookies.find(c => c.startsWith(`${REFERRAL_COOKIE}=`));
    const fail = (e: unknown) => send(400, { error: e instanceof Error ? e.message : "Bad request" });
    try {
      const market = /^\/referral\/(0|[1-9]\d{0,19})$/.exec(path);
      if (req.method === "GET" && market && allowedOrigin && findReferral) {
        const referral = await findReferral(market[1]);
        if (!referral) return send(404, { error: "Unknown market" });
        const touch = service.referralCookie(referral, referralCookie);
        return void res.writeHead(303, {
          location: new URL(`/m/${market[1]}`, allowedOrigin).href,
          "cache-control": "private, no-store",
          ...(touch ? { "set-cookie": touch } : {}),
        }).end();
      }
      if (req.method === "POST" && path === "/auth/challenge") {
        const { address } = await readJson(req);
        return typeof address === "string" ? send(200, service.challenge(address)) : send(400, { error: "address required" });
      }
      if (req.method === "POST" && path === "/auth/wallet") {
        const b = await readJson(req);
        const r = await service.signInWithWallet({ address: String(b.address), message: String(b.message), signature: String(b.signature), country: countryOf(req), referralCookie });
        return send(200, { wallet: r.account.wallet }, r.setCookie);
      }
      if (req.method === "POST" && path === "/auth/privy") {
        const b = await readJson(req);
        const r = await service.signInWithPrivy({ accessToken: String(b.accessToken), country: countryOf(req), referralCookie });
        return send(200, { wallet: r.account.wallet }, r.setCookie);
      }
      if (req.method === "POST" && path === "/auth/logout") return send(200, {}, service.signOut(cookie));

      const shared = /^\/recap\/share\/(\d{4}-\d{2}-\d{2}\.[a-f0-9]{48})$/.exec(path);
      if (req.method === "GET" && shared) {
        const recap = service.sharedRecap(shared[1]);
        return recap ? send(200, recap) : send(404, { error: "Recap unavailable" });
      }
      const s = service.session(cookie);
      if (!s) return send(401, { error: "Sign in first" });
      const roll = s.setCookie;
      if (req.method === "GET" && path === "/me")
        return send(200, { wallet: s.account.wallet, via: s.account.privyUserId ? "email" : "wallet", follows: s.account.follows, acks: service.acksFor(s.account.id), ofac: s.account.ofac === true }, roll);
      if (req.method === "GET" && path === "/streamer/attribution") {
        const query = new URL(req.url ?? "", "http://localhost").searchParams;
        if (query.get("wallet") !== s.account.wallet) return send(403, { error: "Sign in with the connected Streamer wallet" });
        return send(200, await service.streamerAttribution(s.account.wallet), roll);
      }
      if (req.method === "GET" && path === "/recap") {
        const query = new URL(req.url ?? "", "http://localhost").searchParams;
        if (query.get("wallet") !== s.account.wallet) return send(403, { error: "Sign in with the connected Trader wallet" });
        return send(200, await service.recap(s.account.wallet), roll);
      }
      if (req.method === "POST" && path === "/recap/share") {
        if (req.headers["content-type"]?.split(";")[0] !== "application/json") {
          return send(415, { error: "Expected application/json" });
        }
        const { date, wallet } = await readJson(req);
        if (wallet !== s.account.wallet) return send(403, { error: "Sign in with the connected Trader wallet" });
        const share = await service.shareRecap(s.account.wallet, date);
        return share ? send(201, share, roll) : send(409, { error: "Recap unavailable" }, roll);
      }
      if (req.method === "GET" && path === "/eligibility") return send(200, service.eligibility(s.account.id), roll);
      if (req.method === "POST" && path === "/follows/merge") {
        const { follows } = await readJson(req);
        const list = Array.isArray(follows) ? follows.filter((x): x is string => typeof x === "string") : [];
        return send(200, { follows: service.mergeFollows(s.account.id, list) }, roll);
      }
      if (req.method === "PUT" && path === "/follows") {
        const { follows } = await readJson(req);
        const list = Array.isArray(follows) ? follows.filter((x): x is string => typeof x === "string") : [];
        return send(200, { follows: service.setFollows(s.account.id, list) }, roll);
      }
      if (req.method === "GET" && path === "/alerts") return send(200, service.alerts(s.account.id), roll);
      if (req.method === "PUT" && path === "/alerts") return send(200, service.setAlerts(s.account.id, await readJson(req)), roll);
      if (req.method === "POST" && path === "/acks") {
        const { kind } = await readJson(req);
        if (kind !== "stream" && kind !== "game") return send(400, { error: "kind must be stream or game" });
        return send(200, service.acknowledge(s.account.id, kind, countryOf(req)), roll);
      }
      return send(404, { error: "Not found" });
    } catch (e) {
      return fail(e);
    }
  });
}

export async function main() {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is required");
  let privy;
  if (process.env.PRIVY_APP_ID && process.env.PRIVY_APP_SECRET) {
    const { PrivyClient } = await import("@privy-io/node");
    privy = privyVerifier(new PrivyClient({ appId: process.env.PRIVY_APP_ID, appSecret: process.env.PRIVY_APP_SECRET }) as unknown as PrivyLike);
  }
  const service = new AccountService({
    history: process.env.ACCOUNT_HISTORY_FILE ? historyFile(process.env.ACCOUNT_HISTORY_FILE) : undefined,
    store: process.env.ACCOUNT_DB ? createFileStore(process.env.ACCOUNT_DB) : createMemoryStore(),
    domain: process.env.SIGN_IN_DOMAIN ?? "localhost:3100",
    secret,
    privy,
    sanctioned: loadSanctionedSolana(),
    cookieDomain: process.env.COOKIE_DOMAIN,
    secureCookie: process.env.INSECURE_COOKIE !== "1",
  });
  const port = Number(process.env.PORT ?? 3400);
  const streamerUrl = process.env.STREAMER_URL;
  const findReferral = streamerUrl
    ? async (marketId: string): Promise<Referral | null> => {
        const response = await fetch(new URL(`/referral/${marketId}`, streamerUrl), { signal: AbortSignal.timeout(3000) });
        return response.ok ? await response.json() as Referral : null;
      }
    : undefined;
  createAccountServer({ service, allowedOrigin: process.env.ACCOUNT_ALLOWED_ORIGIN, swap: createSwapProxy({ apiKey: process.env.JUPITER_API_KEY }), findReferral }).listen(port, () => console.log(`Account service on :${port}`));
}

if (process.argv[1]?.endsWith("server.ts")) void main();
