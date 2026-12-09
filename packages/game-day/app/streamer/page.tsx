import { Suspense } from "react";
import { StreamerConsole } from "~/components/StreamerConsole";

export default function Page() {
  return (
    <Suspense fallback={<p className="p-6">Loading…</p>}>
      <StreamerConsole crankUrl={process.env.NEXT_PUBLIC_STREAMER_URL} />
    </Suspense>
  );
}
