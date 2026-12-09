import { tierFromHeaders } from "@flashstep/slate-service/src/region.ts";

import { isShortMarketId } from "~/streams/broadcast";

export async function GET(request: Request, { params }: { params: Promise<{ marketId: string }> }) {
  const { marketId } = await params;
  if (!isShortMarketId(marketId)) return new Response("Unknown market", { status: 404 });
  const tier = tierFromHeaders(Object.fromEntries(request.headers.entries()));
  const account = process.env.NEXT_PUBLIC_ACCOUNT_URL;
  // Visit the account host so the first-touch cookie belongs to the same origin as both sign-in endpoints.
  const target = account && tier !== "nothing" ? new URL(`/referral/${marketId}`, account).href : `/m/${marketId}`;
  return new Response(null, { status: 303, headers: { location: target, "cache-control": "private, no-store" } });
}
