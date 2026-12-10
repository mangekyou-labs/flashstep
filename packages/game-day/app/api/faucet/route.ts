import { claimFaucet } from "@flashstep/predict-client";
import { isAddress } from "@solana/kit";

export async function POST(request: Request) {
  const body: unknown = request.headers.get("content-type")?.split(";")[0] === "application/json"
    ? await request.json().catch(() => null)
    : null;
  const wallet = body && typeof body === "object" && "wallet" in body ? body.wallet : null;
  if (typeof wallet !== "string" || !isAddress(wallet)) {
    return Response.json({ error: "Invalid Trader wallet" }, { status: 400 });
  }

  const cookie = request.headers.get("cookie")?.split(/;\s*/).find(value => value.startsWith("fs_session="));
  if (!cookie) return Response.json({ error: "Sign in first" }, { status: 401 });

  const account = process.env.NEXT_PUBLIC_ACCOUNT_URL;
  const base = process.env.NEXT_PUBLIC_PREDICT_URL;
  if (!account || !base) return Response.json({ error: "Demo faucet is unavailable" }, { status: 503 });
  try {
    const session = await fetch(new URL("/me", account), {
      headers: { cookie },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (session.status === 401) return Response.json({ error: "Sign in first" }, { status: 401 });
    if (!session.ok) return Response.json({ error: "Account service unavailable" }, { status: 502 });
    const me: { wallet?: string } = await session.json();
    if (me.wallet !== wallet) return Response.json({ error: "Sign in with the Trader wallet" }, { status: 403 });

    const receipt = await claimFaucet(base.replace(/\/$/, ""), wallet, (url, init) =>
      fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(20_000) }),
    );
    return Response.json({ ok: true, ...receipt });
  } catch {
    return Response.json({ error: "Demo faucet request failed" }, { status: 502 });
  }
}
