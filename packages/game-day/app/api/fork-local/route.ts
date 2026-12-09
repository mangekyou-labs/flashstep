import { geoFromHeaders, tierFromHeaders } from "@flashstep/slate-service/src/region.ts";
import { type ForkLocalOrder, readLocalFork, submitLocalFork } from "~/streams/fork-local";
import { forkLocalRequest } from "~/streams/fork-local-gate";

export const runtime = "nodejs";

function available(req: Request) {
  if (!forkLocalRequest(req, process.env.NODE_ENV)) return false;
  const geo = Object.fromEntries(req.headers.entries());
  return geoFromHeaders(geo).country === "XX" || tierFromHeaders(geo) === "full";
}

export async function GET(req: Request) {
  if (!available(req)) return new Response(null, { status: 404 });
  try {
    return Response.json(await readLocalFork(process.env), { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "The local fork market is unavailable. Check the validator and local configuration." }, { status: 503 });
  }
}

let submitting = false;

export async function POST(req: Request) {
  if (!available(req)) return new Response(null, { status: 404 });
  if (submitting) return new Response(null, { status: 409 });
  submitting = true;
  try {
    const body = await req.json() as ForkLocalOrder;
    return Response.json(await submitLocalFork(process.env, body));
  } catch (err) {
    console.error(err);
    return Response.json({ error: "The local order did not go through. Check your test balance and the market state." }, { status: 400 });
  } finally {
    submitting = false;
  }
}
