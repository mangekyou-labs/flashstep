/** What the Streams tab shows for a Stream: an embedded player, or (Pump.fun, or a link we can't embed) a link. Pure. */

export type PlayerSource =
  | { kind: "embed"; platform: "YouTube" | "Twitch" | "Kick"; src: string }
  | { kind: "link"; platform: "YouTube" | "Pump.fun"; href: string; label: string; thumbnail?: string };

const hostOf = (u: URL) => u.hostname.toLowerCase().replace(/^www\./, "");

/** `parentHost` is the page's own hostname: Twitch refuses to embed without it. */
export function playerFor(url: string, o: { parentHost: string; thumbnail?: string }): PlayerSource | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  const host = hostOf(u);
  const parts = u.pathname.split("/").filter(Boolean);
  const first = parts[0] ?? "";

  if (host === "youtube.com" || host === "youtu.be") {
    const id = host === "youtu.be" ? first : u.searchParams.get("v") ?? (first === "live" || first === "embed" ? parts[1] : undefined);
    if (id && /^[\w-]{6,20}$/.test(id)) return { kind: "embed", platform: "YouTube", src: `https://www.youtube.com/embed/${id}` };
    if (first === "channel" && /^UC[\w-]+$/.test(parts[1] ?? "")) return { kind: "embed", platform: "YouTube", src: `https://www.youtube.com/embed/live_stream?channel=${parts[1]}` };
    return { kind: "link", platform: "YouTube", href: url, label: "Watch on YouTube" };
  }
  if (host === "twitch.tv") {
    if (!/^\w{1,25}$/.test(first)) return null;
    return { kind: "embed", platform: "Twitch", src: `https://player.twitch.tv/?channel=${first.toLowerCase()}&parent=${encodeURIComponent(o.parentHost)}` };
  }
  if (host === "kick.com") {
    if (!/^[\w-]{1,25}$/.test(first)) return null;
    return { kind: "embed", platform: "Kick", src: `https://player.kick.com/${first}` };
  }
  if (host === "pump.fun") return { kind: "link", platform: "Pump.fun", href: url, label: "Watch on Pump.fun", ...(o.thumbnail ? { thumbnail: o.thumbnail } : {}) };
  return null;
}
