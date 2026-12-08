import { Suspense } from "react";
import { FixtureGameDay } from "~/components/FixtureGameDay";

export default function Page() {
  return (
    <Suspense fallback={<p className="p-6">Loading…</p>}>
      <FixtureGameDay />
    </Suspense>
  );
}
