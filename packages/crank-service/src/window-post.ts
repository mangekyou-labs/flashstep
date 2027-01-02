type Target = { origin: string; token: string };
type Message = Record<string, unknown>;
export function valid(t: Target) {
  try {
    const url = new URL(t.origin);
    return (
      url.origin === t.origin &&
      (url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "127.0.0.1")) &&
      typeof t.token === "string" &&
      /^[\w-]{32,128}$/.test(t.token)
    );
  } catch {
    return false;
  }
}
export async function post(target: Target, path: string, data: Message, ms = 5000) {
  if (!valid(target)) throw new Error("Untrusted destination");
  const r = await fetch(target.origin + path, {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(ms),
    headers: { authorization: "Bearer " + target.token, "content-type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!r.ok) {
    await r.body?.cancel();
    throw new Error("Rehearsal request refused: " + r.status);
  }
  return (await r.json()) as Message;
}
