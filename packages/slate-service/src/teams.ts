import type { SlateConfig, TeamRecord, TeamRegistry } from "./config.ts";
import type { JupEvent } from "./jupiter.ts";
import { splitTitle } from "./slate.ts";

export type Overrides = { merge: TeamRecord[]; rename: Record<string, string>; drop: string[] };
export type Clash = { league: string; abbr: string; names: string[] };

export const slugify = (name: string): string =>
  name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/**
 * Build the Team registry from Jupiter's football events. Clashes (one league and abbreviation
 * under two names) are returned for the hand-fixes in teams.overrides.json.
 */
export function buildRegistry(events: JupEvent[], cfg: SlateConfig, ov: Overrides): { registry: TeamRegistry; clashes: Clash[] } {
  const byName = new Map<string, TeamRecord>();
  const claims = new Map<string, Set<string>>(); // "league/abbr" -> names
  for (const e of events) {
    if (!cfg.leagues.some(l => l.slug === e.subcategory) || !splitTitle(e.metadata.title)) continue;
    for (const m of e.markets ?? []) {
      const abbr = m.team?.abbreviation?.toLowerCase();
      if (m.sportsMarketType !== "moneyline" || !abbr || !m.team?.name) continue;
      const name = ov.rename[m.team.name] ?? m.team.name;
      const rec = byName.get(name) ?? { slug: slugify(name), name, aliases: [], entries: [] };
      if (!rec.entries.some(x => x.league === e.subcategory && x.abbr === abbr)) rec.entries.push({ league: e.subcategory!, abbr });
      if (m.team.name !== name && !rec.aliases.includes(m.team.name)) rec.aliases.push(m.team.name);
      byName.set(name, rec);
      const key = `${e.subcategory}/${abbr}`;
      claims.set(key, (claims.get(key) ?? new Set()).add(name));
    }
  }
  for (const m of ov.merge) {
    const cur = byName.get(m.name) ?? [...byName.values()].find(r => r.slug === m.slug);
    if (cur) {
      cur.aliases = [...new Set([...cur.aliases, ...m.aliases])];
      for (const x of m.entries) if (!cur.entries.some(y => y.league === x.league && y.abbr === x.abbr)) cur.entries.push(x);
    } else byName.set(m.name, { ...m });
  }
  const teams = [...byName.values()].filter(t => !ov.drop.includes(t.slug)).sort((a, b) => a.slug.localeCompare(b.slug));
  const clashes: Clash[] = [...claims]
    .filter(([, names]) => names.size > 1)
    .map(([k, names]) => ({ league: k.split("/")[0], abbr: k.split("/")[1], names: [...names] }));
  return { registry: { teams }, clashes };
}
