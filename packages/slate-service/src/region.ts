/**
 * Region tiers from the host's edge geo headers. Pure, so the frontend (before render) and the
 * order proxy read the same config. Nothing: block page. Readonly: Games view-only. Full: everything.
 */
import regions from "../config/regions.json" with { type: "json" };

export type Tier = "nothing" | "readonly" | "full";

export type RegionConfig = {
  nothing: { countries: string[]; regions: string[] };
  readonly: { countries: string[]; regions: string[] };
  unknownCountry: Tier;
  trading: { maxQuoteAgeSecs: number; slippageBps: number; minOrderUsd: number; maxOrderUsdEmailWallet: number };
};

export const REGION_CONFIG = regions as unknown as RegionConfig;

type Headers = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Country and region from Cloudflare or Vercel headers. Country is "XX" when no header is present. */
export function geoFromHeaders(h: Headers): { country: string; region: string | null } {
  const country = (one(h["cf-ipcountry"]) ?? one(h["x-vercel-ip-country"]) ?? "XX").toUpperCase();
  const sub = one(h["cf-region-code"]) ?? one(h["x-vercel-ip-country-region"]);
  return { country, region: sub ? sub.toUpperCase() : null };
}

export function tierFor(geo: { country: string; region?: string | null }, cfg: RegionConfig = REGION_CONFIG): Tier {
  const code = geo.region ? `${geo.country}-${geo.region}` : null;
  if (cfg.nothing.countries.includes(geo.country) || (code && cfg.nothing.regions.includes(code))) return "nothing";
  if (cfg.readonly.countries.includes(geo.country) || (code && cfg.readonly.regions.includes(code))) return "readonly";
  if (geo.country === "XX" || geo.country === "T1" || !/^[A-Z]{2}$/.test(geo.country)) return cfg.unknownCountry;
  return "full";
}

export const tierFromHeaders = (h: Headers, cfg?: RegionConfig): Tier => tierFor(geoFromHeaders(h), cfg);
