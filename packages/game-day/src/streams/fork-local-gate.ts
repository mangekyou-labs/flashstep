export function forkLocalHost(host: string | null, environment: string | undefined): boolean {
  return environment === "development" && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host ?? "");
}

export function forkLocalRequest(request: Request, environment: string | undefined): boolean {
  const url = new URL(request.url);
  const host = request.headers.get("host");
  // Next can normalize the Request URL to localhost even when the browser uses 127.0.0.1.
  if (url.protocol !== "http:" || !forkLocalHost(url.host, environment) || !forkLocalHost(host, environment)) return false;
  return request.method === "GET" || (request.method === "POST" && request.headers.get("origin") === `http://${host}`);
}
