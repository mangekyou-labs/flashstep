import { describe, expect, it } from "vitest";
import { checkCors, checkHealth, targetsFor } from "../smoke-lib.ts";

describe("checkHealth", () => {
  it("passes on the expected status and fails with the status seen otherwise", () => {
    expect(checkHealth({ name: "slate", path: "/slate", expect: 200 }, { status: 200, headers: {} })).toEqual({ ok: true });
    expect(checkHealth({ name: "slate", path: "/slate", expect: 200 }, { status: 502, headers: {} })).toEqual({ ok: false, why: "slate /slate answered 502, expected 200" });
  });
});

describe("checkCors", () => {
  const origin = "https://app.example.com";
  it("accepts an exact allowed origin", () => {
    expect(checkCors("account", origin, { status: 200, headers: { "access-control-allow-origin": origin } })).toEqual({ ok: true });
  });
  it("refuses a missing header, a wildcard on a credentialed service and another origin", () => {
    expect(checkCors("account", origin, { status: 200, headers: {} }).ok).toBe(false);
    expect(checkCors("account", origin, { status: 200, headers: { "access-control-allow-origin": "*" } }, { credentials: true }).ok).toBe(false);
    expect(checkCors("account", origin, { status: 200, headers: { "access-control-allow-origin": "https://evil.example" } }).ok).toBe(false);
  });
  it("lets a wildcard through on a public read-only service", () => {
    expect(checkCors("slate", origin, { status: 200, headers: { "access-control-allow-origin": "*" } })).toEqual({ ok: true });
  });
});

describe("targetsFor", () => {
  it("builds one host per service under the domain and leaves the gateway to --kora", () => {
    const t = targetsFor("rehearsal.test", { kora: false });
    expect(t.map(x => `${x.name} ${x.host}`)).toEqual([
      "account account.rehearsal.test",
      "slate slate.rehearsal.test",
      "streamer streamer.rehearsal.test",
      "heartbeat heartbeat.rehearsal.test",
    ]);
    expect(targetsFor("rehearsal.test", { kora: true }).at(-1)).toMatchObject({ name: "kora", host: "kora.rehearsal.test", path: "/health" });
  });
});
