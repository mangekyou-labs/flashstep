/**
 * What opening a shared link does. Pure.
 * A market link opens that detail over the visitor's own first screen. A position link carries a card for display only:
 * it never opens the sharer's side. /t and /l add a local Follow the visitor can undo.
 */
import { initialUi, reduceUi, type Snapshot, type UiState } from "~/screen-model";
import { followable, followName } from "~/screen-model/follows";
import type { Result } from "~/screen-model";
import type { CardSpec } from "./card";

export type DeepLink =
  | { kind: "game"; id: string; result?: Result; card: CardSpec | null }
  | { kind: "market"; id: string; card: CardSpec | null }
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
  return { follows: [...snap.follows, key], undo: snap.follows, toast: `Following ${followName(snap, key)}.` };
}

/** Reads the path and query of a share URL. Unknown shapes give null, and the app just opens normally. */
export function parseDeepLink(pathname: string, params: URLSearchParams, parseCard: (q: URLSearchParams) => CardSpec | null): DeepLink | null {
  const [seg, raw] = pathname.split("/").filter(Boolean);
  if (!raw) return null;
  const id = decodeURIComponent(raw);
  if (seg === "t") return { kind: "team", slug: id };
  if (seg === "l") return { kind: "league", name: id };
  const card = parseCard(params);
  if (seg === "g") {
    const r = params.get("r");
    return { kind: "game", id, result: r === "home" || r === "draw" || r === "away" ? r : undefined, card };
  }
  if (seg === "m") return { kind: "market", id, card };
  return null;
}

export { initialUi };
