import { Suspense } from "react";
import { PrivyCheck } from "~/components/PrivyCheck";

/** Dev-only build check for ticket 10. Needs NEXT_PUBLIC_PRIVY_APP_ID and a running Kora; see the note at the top of PrivyCheck. */
export default function Page() {
  return (
    <Suspense fallback={<p className="p-6">Loading…</p>}>
      <PrivyCheck />
    </Suspense>
  );
}
