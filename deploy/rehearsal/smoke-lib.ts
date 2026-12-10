/** Pure parts of the smoke script: what to ask each service and how to judge the answer. */
export type Reply = { status: number; headers: Record<string, string> };
export type Target = { name: string; host: string; path: string; expect: number; credentials: boolean };
export type Verdict = { ok: true } | { ok: false; why: string };

export function checkHealth(t: { name: string; path: string; expect: number }, r: Reply): Verdict {
  return r.status === t.expect ? { ok: true } : { ok: false, why: `${t.name} ${t.path} answered ${r.status}, expected ${t.expect}` };
}

/** The service must name the rehearsal origin. A wildcard is fine only where the service sends no cookies. */
export function checkCors(name: string, origin: string, r: Reply, opts: { credentials?: boolean } = {}): Verdict {
  const allow = r.headers["access-control-allow-origin"];
  if (allow === origin) return { ok: true };
  if (allow === "*" && !opts.credentials) return { ok: true };
  return { ok: false, why: `${name} sent access-control-allow-origin ${allow ?? "(none)"}, expected ${origin}` };
}

/** One host name per service under the domain. */
export function targetsFor(domain: string, opts: { kora: boolean }): Target[] {
  const t: Target[] = [
    { name: "account", host: `account.${domain}`, path: "/health", expect: 200, credentials: true },
    { name: "slate", host: `slate.${domain}`, path: "/slate", expect: 200, credentials: false },
    { name: "streamer", host: `streamer.${domain}`, path: "/streams", expect: 200, credentials: false },
    { name: "heartbeat", host: `heartbeat.${domain}`, path: "/crank-status", expect: 200, credentials: false },
  ];
  if (opts.kora) t.push({ name: "kora", host: `kora.${domain}`, path: "/health", expect: 200, credentials: false });
  return t;
}
