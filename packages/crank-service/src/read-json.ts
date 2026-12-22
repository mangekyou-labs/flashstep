import type { IncomingMessage } from "node:http";

const MAX_CHARS = 8192;

/** A request's JSON body, or the refusal to send back. An empty body reads as `{}`. */
export async function readJson(req: IncomingMessage): Promise<{ ok: true; body: unknown } | { ok: false; status: 400 | 413; error: string }> {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > MAX_CHARS) return { ok: false, status: 413, error: "too large" };
  }
  try {
    return { ok: true, body: raw ? JSON.parse(raw) : {} };
  } catch {
    return { ok: false, status: 400, error: "bad json" };
  }
}
