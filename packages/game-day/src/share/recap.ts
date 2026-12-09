export type Recap = {
  date: string;
  positions: readonly {
    title: string;
    collateral: "game" | "demo";
    outcome: "won" | "lost" | "split" | "refund";
    returnPercent: string | null;
  }[];
  returns: Partial<Record<"game" | "demo", string | null>>;
};
export type RecapResult = { status: "ready"; recap: Recap } | { status: "empty" | "unavailable"; date: string };

export function recapIdDate(id: string): string | null {
  const date = /^(\d{4}-\d{2}-\d{2})\.[a-f0-9]{48}$/.exec(id)?.[1];
  if (!date) return null;
  const parsed = new Date(date);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(`${date}T`) ? date : null;
}

export async function fetchSharedRecap(base: string | undefined, id: string, fetchFn = fetch): Promise<Recap | null> {
  const date = recapIdDate(id);
  if (!base || !date) return null;
  try {
    const response = await fetchFn(new URL(`/recap/share/${id}`, base), { cache: "no-store", signal: AbortSignal.timeout(3000) });
    if (!response.ok) return null;
    const recap = await response.json() as Recap;
    return recap.date === date ? recap : null;
  } catch {
    return null;
  }
}
