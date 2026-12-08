import type { SlateConfig } from "./config.ts";
import type { JupiterClient } from "./jupiter.ts";

export type LeagueCheck = { slug: string; configuredName: string; found: boolean; apiName?: string };

/** Ask Jupiter whether each allowlisted league slug exists. Run at build time. */
export async function checkLeagues(jupiter: JupiterClient, cfg: SlateConfig, pauseMs = 0): Promise<LeagueCheck[]> {
  const out: LeagueCheck[] = [];
  for (const l of cfg.leagues) {
    const r = await jupiter.leagueSeen(l.slug);
    out.push({ slug: l.slug, configuredName: l.name, found: r.found, apiName: r.league });
    if (pauseMs) await new Promise(res => setTimeout(res, pauseMs));
  }
  return out;
}
