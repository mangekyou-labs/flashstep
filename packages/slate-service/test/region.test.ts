import { describe, expect, it } from "vitest";
import { tierFor, tierFromHeaders } from "../src/region.ts";

describe("region tiers", () => {
  it("blocks sanctioned places entirely", () => {
    for (const c of ["IR", "KP", "CU", "SY", "MM"]) expect(tierFor({ country: c })).toBe("nothing");
    expect(tierFor({ country: "UA", region: "43" })).toBe("nothing"); // Crimea
  });
  it("makes the union of venue lists plus Vietnam read-only", () => {
    for (const c of ["US", "KR", "AU", "TW", "SG", "GB", "DE", "FR", "VN", "JP"]) expect(tierFor({ country: c })).toBe("readonly");
    expect(tierFor({ country: "CA", region: "ON" })).toBe("readonly");
  });
  it("trades everywhere else", () => {
    expect(tierFor({ country: "CH" })).toBe("full");
    expect(tierFor({ country: "CA", region: "NS" })).toBe("full");
    expect(tierFor({ country: "UA", region: "30" })).toBe("full");
  });
  it("fails closed for Games when the country is unknown", () => {
    expect(tierFromHeaders({})).toBe("readonly");
    expect(tierFromHeaders({ "cf-ipcountry": "T1" })).toBe("readonly");
  });
  it("reads Cloudflare and Vercel headers", () => {
    expect(tierFromHeaders({ "cf-ipcountry": "vn" })).toBe("readonly");
    expect(tierFromHeaders({ "x-vercel-ip-country": "CH" })).toBe("full");
    expect(tierFromHeaders({ "x-vercel-ip-country": "CA", "x-vercel-ip-country-region": "QC" })).toBe("readonly");
  });
});
