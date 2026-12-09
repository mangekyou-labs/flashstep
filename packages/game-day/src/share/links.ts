/** Share link shapes, the X and Telegram targets, and in-app browser detection. Pure. */
import { type CardSpec, cardToQuery } from "./card";

export type ShareKind = "game" | "market" | "recap";
const SEG: Record<ShareKind, string> = { game: "g", market: "m", recap: "r" };

/** The link a Trader shares: the page that carries the card in its Open Graph tags, then opens the detail. */
export const shareUrl = (origin: string, kind: ShareKind, id: string, spec: CardSpec) => `${origin}/${SEG[kind]}/${encodeURIComponent(id)}${kind === "recap" ? "" : `?${cardToQuery(spec)}`}`;

/** The card image for a link: same shape under /og, outside the region gate. */
export const ogImagePath = (kind: ShareKind, id: string, query: string) => `/og/${SEG[kind]}/${encodeURIComponent(id)}${kind === "recap" ? "" : `?${query}`}`;

export function shareTargets(url: string, text: string) {
  const u = encodeURIComponent(url);
  const t = encodeURIComponent(text);
  return {
    x: `https://twitter.com/intent/tweet?text=${t}&url=${u}`,
    telegram: `https://t.me/share/url?url=${u}&text=${t}`,
  };
}

/** Which in-app browser opened the page, if any. Wallet extensions are missing there, so sign-in suggests email. */
export function inAppBrowser(ua: string): "x" | "telegram" | null {
  if (/Telegram/i.test(ua)) return "telegram";
  if (/Twitter|TwitterAndroid/i.test(ua)) return "x";
  return null;
}
