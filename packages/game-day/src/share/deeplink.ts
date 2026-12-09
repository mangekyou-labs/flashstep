/**
 * What opening a shared link does. Pure.
 * A market link opens that detail over the visitor's own first screen. A position link carries a card for display only:
 * it never opens the sharer's side. /t and /l add a local Follow the visitor can undo.
 */
import { reduceUi, type Snapshot, type UiState } from "~/screen-model";
import { followable, followName, toggleFollow } from "~/screen-model/follows";
import type { Result } from "~/screen-model";
import { openFromSearch } from "~/alerts/alerts";
import { cardFromQuery, type CardSpec } from "./card";

export type DeepLink =
  | { kind: "game"; id: string; result?: Result; card: CardSpec | null }
  | { kind: "market"; id: string; card: CardSpec | null }
  | { kind: "recap"; id: string; card: Extract<CardSpec, { kind: "recap" }> }
  | { kind: "team"; slug: string }
  | { kind: "league"; name: string };

export function openFromLink(ui: UiState, link: DeepLink): UiState {
  if (link.kind === "game") return reduceUi(ui, { type: "open-game", id: link.id, result: link.result, side: "YES", mode: "buy" });
  if (link.kind === "market") return reduceUi(ui, { type: "open-market", id: link.id, side: "YES", mode: "buy" });
  return ui;
}

/** A Follow from /t/<team> or /l/<league>. Null when there is nothing to do: already followed, or not a Team or league we know. */
export function followFromLink(snap: Snapshot, link: DeepLink): { follows: string[]; undo: string[]; toast: string } | null {
  if (link.kind !== "team" && link.kind !== "league") return null;
  const key = link.kind === "team" ? link.slug : link.name;
  const known = link.kind === "team" ? (snap.teams ?? []).some(t => t.slug === key) : followable(snap).has(key) && snap.slate.some(g => g.league === key);
  if (!known || snap.follows.includes(key)) return null;
  const next = toggleFollow(snap, key);
  if (next.rejected) return null;
  return { follows: next.follows, undo: snap.follows, toast: `Following ${followName(snap, key)}.` };
}

/** Reads the path and query of a share URL. Unknown shapes give null, and the app just opens normally. */
export function parseDeepLink(pathname: string, params: URLSearchParams, parseCard = cardFromQuery): DeepLink | null {
  const [seg, raw, extra] = pathname.split("/").filter(Boolean);
  if (!seg) {
    // The older form, `/?open=game:<id>`, which alert notifications use: the same link, without a card.
    const t = openFromSearch(`?${params.toString()}`);
    return t ? { kind: t.kind, id: t.id, card: null } : null;
  }
  if (!raw || extra || !["t", "l", "g", "m"].includes(seg)) return null;
  let id: string;
  try {
    id = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (seg === "t") return { kind: "team", slug: id };
  if (seg === "l") return { kind: "league", name: id };
  const card = parseCard(params);
  if (seg === "g") {
    const r = params.get("r");
    return { kind: "game", id, result: r === "home" || r === "draw" || r === "away" ? r : undefined, card: card?.kind === "game" ? card : null };
  }
  return { kind: "market", id, card: card?.kind === "market" ? card : null };
}
