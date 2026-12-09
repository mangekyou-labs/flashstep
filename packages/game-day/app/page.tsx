import { tierFromHeaders } from "@flashstep/slate-service/src/region.ts";
import { headers } from "next/headers";
import { Suspense } from "react";
import { FixtureGameDay } from "~/components/FixtureGameDay";

/** The region tier comes from the host's edge geo header, before anything renders. Nothing gets the block page and no app code. */
export default async function Page() {
  const tier = tierFromHeaders(Object.fromEntries((await headers()).entries()));
  if (tier === "nothing")
    return (
      <main className="mx-auto max-w-md p-6">
        <h1 className="text-xl font-semibold">Not available in your region</h1>
        <p className="mt-2 text-sm">We can&apos;t offer this service where you are. This follows sanctions rules and isn&apos;t a judgement about you.</p>
      </main>
    );
  return (
    <Suspense fallback={<p className="p-6">Loading…</p>}>
      <FixtureGameDay region={tier} />
    </Suspense>
  );
}
