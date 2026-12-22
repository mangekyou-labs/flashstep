import { afterEach, expect, it, vi } from "vitest";
import { GET, POST } from "../../app/api/account/[...path]/route";

const app = "https://preview.example";
const account = "https://account.example";
const path = (...segments: string[]) => ({ params: Promise.resolve({ path: segments }) });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("establishes and reuses the Account cookie through the app origin", async () => {
  vi.stubEnv("NEXT_PUBLIC_ACCOUNT_URL", account);
  const cookie = "fs_session=example; Path=/; HttpOnly; SameSite=Lax; Secure";
  const upstream = vi.fn()
    .mockResolvedValueOnce(Response.json({ wallet: "wallet" }, { headers: { "set-cookie": cookie } }))
    .mockResolvedValueOnce(Response.json({ wallet: "wallet", follows: [] }));
  vi.stubGlobal("fetch", upstream);

  const body = JSON.stringify({ accessToken: "test-access-token" });
  const login = await POST(new Request("http://internal-next.local/api/account/auth/privy", { method: "POST", headers: { "content-type": "application/json", host: "preview.example", "x-forwarded-proto": "https", origin: app }, body }), path("auth", "privy"));
  expect(login.status).toBe(200);
  expect(login.headers.get("set-cookie")).toBe(cookie);
  expect(upstream).toHaveBeenNthCalledWith(1, new URL(`${account}/auth/privy`), expect.objectContaining({ method: "POST", body }));

  const me = await GET(new Request(`${app}/api/account/me`, { headers: { cookie: "privy=private; fs_session=example" } }), path("me"));
  expect(await me.json()).toEqual({ wallet: "wallet", follows: [] });
  expect(upstream.mock.calls[1][0]).toEqual(new URL(`${account}/me`));
  expect(upstream.mock.calls[1][1].headers.get("cookie")).toBe("fs_session=example");
});

it("limits requests to supported Account endpoints and rejects cross-origin writes", async () => {
  vi.stubEnv("NEXT_PUBLIC_ACCOUNT_URL", account);
  const upstream = vi.fn();
  vi.stubGlobal("fetch", upstream);

  const unknown = await GET(new Request(`${app}/api/account/internal`), path("internal"));
  const crossOrigin = await POST(new Request(`${app}/api/account/auth/logout`, { method: "POST", headers: { origin: "https://untrusted.example" } }), path("auth", "logout"));

  expect(unknown.status).toBe(404);
  expect(crossOrigin.status).toBe(403);
  expect(upstream).not.toHaveBeenCalled();
});

it("sets the first-touch cookie and redirects a short link on the app origin", async () => {
  vi.stubEnv("NEXT_PUBLIC_ACCOUNT_URL", account);
  const cookie = "fs_referral=example; Path=/; SameSite=Lax; Secure";
  const upstream = vi.fn().mockResolvedValue(new Response(null, { status: 303, headers: { "set-cookie": cookie, location: "https://other.example/m/42" } }));
  vi.stubGlobal("fetch", upstream);

  const reply = await GET(new Request(`${app}/api/account/referral/42?ref=creator`), path("referral", "42"));

  expect(upstream).toHaveBeenCalledWith(new URL(`${account}/referral/42?ref=creator`), expect.objectContaining({ redirect: "manual" }));
  expect(reply.status).toBe(303);
  expect(reply.headers.get("location")).toBe("/m/42");
  expect(reply.headers.get("set-cookie")).toBe(cookie);
});

it("opens a market nobody gets attribution for, such as a rehearsal market, without a cookie", async () => {
  vi.stubEnv("NEXT_PUBLIC_ACCOUNT_URL", account);
  const upstream = vi.fn().mockImplementation(() => Response.json({ error: "Unknown market" }, { status: 404 }));
  vi.stubGlobal("fetch", upstream);

  const reply = await GET(new Request(`${app}/api/account/referral/42`), path("referral", "42"));
  expect(reply.status).toBe(303);
  expect(reply.headers.get("location")).toBe("/m/42");
  expect(reply.headers.get("set-cookie")).toBeNull();
  expect((await GET(new Request(`${app}/api/account/me`), path("me"))).status).toBe(404);
});

it("forwards only Vercel's platform-owned country header", async () => {
  vi.stubEnv("NEXT_PUBLIC_ACCOUNT_URL", account);
  vi.stubEnv("VERCEL", "1");
  const upstream = vi.fn().mockImplementation(() => Response.json({}));
  vi.stubGlobal("fetch", upstream);
  const request = () => new Request(`${app}/api/account/me`, { headers: { "cf-ipcountry": "GB", "x-vercel-ip-country": "US" } });

  await GET(request(), path("me"));
  expect(Object.fromEntries(upstream.mock.calls[0][1].headers)).toEqual({ "x-vercel-ip-country": "US" });

  vi.stubEnv("VERCEL", "");
  await GET(request(), path("me"));
  expect(Object.fromEntries(upstream.mock.calls[1][1].headers)).toEqual({});
});
