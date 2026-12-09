import { describe, expect, it } from "vitest";
import { forkLocalRequest } from "./fork-local-gate";

function request(url: string, method = "GET", origin?: string) {
  return new Request(url, { method, headers: { host: new URL(url).host, ...(origin ? { origin } : {}) } });
}

const base = "http://localhost:3100";

describe("local fork route", () => {
  it("requires the development server and local browser", () => {
    expect(forkLocalRequest(request(base), "development")).toBe(true);
    expect(forkLocalRequest(request(base), "production")).toBe(false);
    expect(forkLocalRequest(request("http://host.test"), "development")).toBe(false);
    expect(forkLocalRequest(new Request(base, { headers: { host: "host.test" } }), "development")).toBe(false);
  });

  it("requires an exact same-origin write", () => {
    expect(forkLocalRequest(request(base, "POST", base), "development")).toBe(true);
    expect(forkLocalRequest(request(base, "POST", "http://localhost:3101"), "development")).toBe(false);
    expect(forkLocalRequest(request(base, "POST"), "development")).toBe(false);
    expect(forkLocalRequest(new Request(base, { method: "POST", headers: { host: "127.0.0.1:3100", origin: "http://127.0.0.1:3100" } }), "development")).toBe(true);
  });
});
