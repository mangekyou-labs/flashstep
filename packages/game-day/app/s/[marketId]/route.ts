import { tierFromHeaders } from "@flashstep/slate-service/src/region.ts";

import { ACCOUNT_BROWSER_BASE } from "~/auth/account-client";
import { isShortMarketId } from "~/streams/broadcast";

export async function GET(request: Request, { params }: { params: Promise<{ marketId: string }> }) {
  const { marketId } = await params;
  if (!isShortMarketId(marketId)) return new Response("Unknown market", { status: 404 });
  const tier = tierFromHeaders(Object.fromEntries(request.headers.entries()));
  const account = process.env.NEXT_PUBLIC_ACCOUNT_URL;
  // Keep the first-touch cookie on the app origin with the Account session.
  const target = account && tier !== "nothing" ? `${ACCOUNT_BROWSER_BASE}/referral/${marketId}` : `/m/${marketId}`;
  return new Response(null, { status: 303, headers: { location: target, "cache-control": "private, no-store" } });
}
