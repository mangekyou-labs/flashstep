const accountPaths = {
  GET: ["/me", "/alerts", "/recap", "/streamer/attribution"],
  POST: ["/auth/challenge", "/auth/wallet", "/auth/privy", "/auth/logout", "/follows/merge", "/acks", "/recap/share"],
  PUT: ["/follows", "/alerts"],
};

const accountCookie = /^fs_(session|referral)=/;
type Route = { params: Promise<{ path: string[] }> };

async function forward(method: keyof typeof accountPaths, request: Request, { params }: Route) {
  const path = `/${(await params).path.join("/")}`;
  const referral = method === "GET" ? /^\/referral\/(0|[1-9]\d{0,19})$/.exec(path) : null;
  if (!accountPaths[method].includes(path) && !referral) return Response.json({ error: "Not found" }, { status: 404 });

  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  // Next can normalize the request URL to its bind address behind a proxy.
  const host = request.headers.get("host") ?? url.host;
  const forwardedProtocol = request.headers.get("x-forwarded-proto");
  const protocol = forwardedProtocol === "http" || forwardedProtocol === "https" ? `${forwardedProtocol}:` : url.protocol;
  if (method !== "GET" && origin && origin !== `${protocol}//${host}`) return Response.json({ error: "Forbidden" }, { status: 403 });
  if (method !== "GET" && request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return Response.json({ error: "Expected application/json" }, { status: 415 });
  }
  const base = process.env.NEXT_PUBLIC_ACCOUNT_URL;
  if (!base) return Response.json({ error: "Account service unavailable" }, { status: 503 });

  const headers = new Headers();
  const cookie = request.headers.get("cookie")?.split(/;\s*/).filter(value => accountCookie.test(value)).join("; ");
  if (cookie) headers.set("cookie", cookie);
  const contentType = request.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  const country = process.env.VERCEL === "1" ? request.headers.get("x-vercel-ip-country") : null;
  if (country && /^[A-Z]{2}$/.test(country)) headers.set("x-vercel-ip-country", country);

  try {
    const upstream = await fetch(new URL(`${path}${url.search}`, base), {
      method,
      headers,
      body: method === "GET" ? undefined : await request.text(),
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    const replyHeaders = new Headers({ "cache-control": "private, no-store" });
    // No attribution for this market (a rehearsal market never has any): the short link still opens it.
    if (referral && upstream.status === 404) {
      replyHeaders.set("location", `/m/${referral[1]}`);
      return new Response(null, { headers: replyHeaders, status: 303 });
    }
    const contentType = upstream.headers.get("content-type");
    if (contentType) replyHeaders.set("content-type", contentType);
    for (const value of upstream.headers.getSetCookie()) {
      if (accountCookie.test(value)) replyHeaders.append("set-cookie", value);
    }
    if (referral && upstream.status === 303) replyHeaders.set("location", `/m/${referral[1]}`);
    return new Response(upstream.body, { headers: replyHeaders, status: upstream.status });
  } catch {
    return Response.json({ error: "Account service unavailable" }, { status: 502 });
  }
}

export const GET = (request: Request, route: Route) => forward("GET", request, route);
export const POST = (request: Request, route: Route) => forward("POST", request, route);
export const PUT = (request: Request, route: Route) => forward("PUT", request, route);
