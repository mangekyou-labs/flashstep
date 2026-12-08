import { readFileSync } from "node:fs";

export type LeagueConfig = { slug: string; name: string };
export type SlateConfig = {
  leagues: LeagueConfig[];
  volumeFloorUsd: number;
  gameDayStartUtcHour: number;
  cadenceSecs: { live: number; upcoming: number; list: number };
  requestTimeoutMs: number;
  listMaxPages: number;
  heldTtlSecs: number;
  sseKeepaliveSecs: number;
};

export type TeamEntry = { league: string; abbr: string };
export type TeamRecord = { slug: string; name: string; aliases: string[]; entries: TeamEntry[] };
export type TeamRegistry = { teams: TeamRecord[] };

const read = <T>(rel: string): T => JSON.parse(readFileSync(new URL(`../config/${rel}`, import.meta.url), "utf8")) as T;

export const loadSlateConfig = (): SlateConfig => read<SlateConfig>("slate.json");
export const loadTeamRegistry = (): TeamRegistry => read<TeamRegistry>("teams.json");
export const loadTeamOverrides = () =>
  read<{ merge: TeamRecord[]; rename: Record<string, string>; drop: string[] }>("teams.overrides.json");
