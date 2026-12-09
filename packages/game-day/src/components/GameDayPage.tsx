import { geoFromHeaders, tierFromHeaders } from "@flashstep/slate-service/src/region.ts";
import { headers } from "next/headers";
import { Suspense } from "react";
import type { DeepLink } from "~/share/deeplink";
import { forkLocalHost } from "~/streams/fork-local-gate";
import { FixtureGameDay } from "./FixtureGameDay";

/** The region tier comes from the host's edge geo header, before anything renders. Nothing gets the block page and no app code. */
export async function GameDayPage({ link, localFork = false }: { link: DeepLink | null; localFork?: boolean }) {
  const request = await headers();
  const geo = Object.fromEntries(request.entries());
  const local = localFork && forkLocalHost(request.get("host"), process.env.NODE_ENV) && geoFromHeaders(geo).country === "XX";
  const tier = local ? "full" : tierFromHeaders(geo);
  if (tier === "nothing")
    return (
      <main className="mx-auto max-w-md p-6">
        <h1 className="text-xl font-semibold">Not available in your region</h1>
        <p className="mt-2 text-sm">We can&apos;t offer this service where you are. This follows sanctions rules and isn&apos;t a judgement about you.</p>
      </main>
    );
  return (
    <Suspense fallback={<p className="p-6">Loading…</p>}>
      <FixtureGameDay region={tier} link={link} />
    </Suspense>
  );
}
