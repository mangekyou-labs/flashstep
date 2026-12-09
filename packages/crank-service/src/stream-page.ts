/** Reading a Stream's public page for the verification code, and Pump.fun's undocumented livestream API for `creatorAddress`. */

const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

/** Only the title and the descriptions: a code in chat or the page body must not verify a Stream. */
export function titleAndDescription(html: string): string {
  const out: string[] = [];
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (title) out.push(decode(title[1]));
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/(?:property|name)=["'](?:og:title|og:description|twitter:title|twitter:description|description)["']/i.test(tag)) continue;
    const c = /content=(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    if (c) out.push(decode(c[1] ?? c[2] ?? ""));
  }
  const yt = /"shortDescription":"((?:[^"\\]|\\.)*)"/.exec(html);
  if (yt) {
    try {
      out.push(JSON.parse(`"${yt[1]}"`) as string);
    } catch {
      /* leave it out */
    }
  }
  return out.join("\n");
}

export function pumpCreatorFrom(json: unknown): string | null {
  if (Array.isArray(json)) return json.map(pumpCreatorFrom).find(x => x !== null) ?? null;
  if (json && typeof json === "object") {
    const o = json as Record<string, unknown>;
    if (typeof o.creatorAddress === "string") return o.creatorAddress;
    for (const v of Object.values(o)) {
      const r = typeof v === "object" ? pumpCreatorFrom(v) : null;
      if (r) return r;
    }
  }
  return null;
}

/** Live fetchers. The Pump.fun endpoint is UNVERIFIED (Cloudflare blocked the probes), so any failure is a null and the code is the fallback. */
export const fetchStreamPage = async (url: string): Promise<string> => {
  const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (compatible; GameDayVerifier/1.0)" }, signal: AbortSignal.timeout(8000), redirect: "follow" });
  return titleAndDescription(await r.text());
};

export const fetchPumpCreator = (base = "https://livestream-api.pump.fun") => async (mint: string): Promise<string | null> => {
  const r = await fetch(`${base}/livestream?mintId=${encodeURIComponent(mint)}`, { signal: AbortSignal.timeout(5000) });
  return r.ok ? pumpCreatorFrom(await r.json()) : null;
};
