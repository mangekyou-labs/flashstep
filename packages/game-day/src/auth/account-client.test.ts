import { describe, expect, it } from "vitest";
import { createAccountClient } from "./account-client";

function fake(responses: Record<string, { status?: number; body: unknown }>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const r = responses[`${init?.method ?? "GET"} ${new URL(url).pathname}`];
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as typeof fetch;
  return { calls, client: createAccountClient("http://acct", fetchFn) };
}

describe("account client", () => {
  it("always sends the session cookie", async () => {
    const { calls, client } = fake({ "GET /me": { body: { wallet: "W", via: "wallet", follows: ["a"], acks: { stream: false, game: true } } } });
    expect(await client.me()).toEqual({ wallet: "W", via: "wallet", follows: ["a"], acks: { stream: false, game: true } });
    expect(calls[0].init?.credentials).toBe("include");
  });
  it("answers null from me() when there is no session, and throws the server's message on other failures", async () => {
    const a = fake({ "GET /me": { status: 401, body: { error: "Sign in first" } }, "POST /auth/wallet": { status: 400, body: { error: "Bad signature" } } });
    expect(await a.client.me()).toBeNull();
    await expect(a.client.wallet({ address: "A", message: "m", signature: "s" })).rejects.toThrow("Bad signature");
  });
  it("posts the Privy access token, merges Follows and acknowledges", async () => {
    const { calls, client } = fake({
      "POST /auth/privy": { body: { wallet: "W" } },
      "POST /follows/merge": { body: { follows: ["a", "b"] } },
      "POST /acks": { body: { recorded: true } },
      "PUT /follows": { body: { follows: ["c"] } },
    });
    await client.privy("tok");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ accessToken: "tok" });
    expect(await client.mergeFollows(["b"])).toEqual(["a", "b"]);
    expect(await client.setFollows(["c"])).toEqual(["c"]);
    expect(await client.acknowledge("game")).toEqual({ recorded: true });
  });
  it("reads and saves the Trader's alert settings", async () => {
    const prefs = { settle: true, prices: [] };
    const { calls, client } = fake({ "GET /alerts": { body: { settle: false, prices: [] } }, "PUT /alerts": { body: prefs } });
    expect(await client.alerts()).toEqual({ settle: false, prices: [] });
    expect(await client.setAlerts(prefs)).toEqual(prefs);
    expect(calls[1].init?.method).toBe("PUT");
    expect(JSON.parse(String(calls[1].init?.body))).toEqual(prefs);
  });
});
