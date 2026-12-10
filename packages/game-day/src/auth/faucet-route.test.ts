import { afterEach, expect, it, vi } from "vitest";
import { POST } from "../../app/api/faucet/route";

const wallet = "FwbktQ7JJWwi375eTKBHeNiEVe5veVnqxvAFiTrPT5Pv";
const account = "https://account.example";
const request = (body: Record<string, unknown>, cookie?: string) =>
  new Request("https://preview.example/api/faucet", { method: "POST", headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("lets a Trader claim through the app origin with Predict's player role", async () => {
  vi.stubEnv("NEXT_PUBLIC_ACCOUNT_URL", account);
  vi.stubEnv("NEXT_PUBLIC_PREDICT_URL", "https://predict.example");
  const upstream = vi.fn()
    .mockResolvedValueOnce(Response.json({ wallet }))
    .mockResolvedValueOnce(Response.json({ ok: true, signature: "faucet-signature", amount: 1000 }));
  vi.stubGlobal("fetch", upstream);

  const response = await POST(request({ wallet, role: "builder", url: "https://untrusted.example" }, "privy=private; fs_session=example; fs_referral=private"));

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, signature: "faucet-signature", amount: 1000 });
  expect(upstream).toHaveBeenNthCalledWith(1, new URL(`${account}/me`), expect.objectContaining({ headers: { cookie: "fs_session=example" }, cache: "no-store" }));
  expect(upstream).toHaveBeenNthCalledWith(2, "https://predict.example/api/faucet", expect.objectContaining({ method: "POST", body: JSON.stringify({ wallet, role: "player" }) }));
});

it("requires an Account session and rejects claims to a different Trader wallet", async () => {
  vi.stubEnv("NEXT_PUBLIC_ACCOUNT_URL", account);
  vi.stubEnv("NEXT_PUBLIC_PREDICT_URL", "https://predict.example");
  const upstream = vi.fn()
    .mockResolvedValueOnce(Response.json({ error: "Sign in first" }, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ wallet: "another-wallet" }));
  vi.stubGlobal("fetch", upstream);

  expect((await POST(request({ wallet }))).status).toBe(401);
  expect(upstream).not.toHaveBeenCalled();
  expect((await POST(request({ wallet }, "fs_session=expired"))).status).toBe(401);
  expect((await POST(request({ wallet }, "fs_session=example"))).status).toBe(403);
  expect(upstream.mock.calls.map(([url]) => url.href)).toEqual([`${account}/me`, `${account}/me`]);
});

it("rejects a malformed wallet before calling Predict", async () => {
  vi.stubEnv("NEXT_PUBLIC_PREDICT_URL", "https://predict.example");
  const upstream = vi.fn();
  vi.stubGlobal("fetch", upstream);

  const response = await POST(request({ wallet: "not-an-address" }));

  expect(response.status).toBe(400);
  expect(upstream).not.toHaveBeenCalled();
});
