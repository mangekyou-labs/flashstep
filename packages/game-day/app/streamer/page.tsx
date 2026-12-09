import { Suspense } from "react";
import { StreamerConsole } from "~/components/StreamerConsole";

export default function Page() {
  return (
    <Suspense fallback={<p className="p-6">Loading…</p>}>
      <StreamerConsole
        accountUrl={process.env.NEXT_PUBLIC_ACCOUNT_URL}
        crankUrl={process.env.NEXT_PUBLIC_STREAMER_URL}
        fork={
          process.env.NEXT_PUBLIC_FORK_COLLATERAL_MINT && process.env.NEXT_PUBLIC_READINGS_PROGRAM && process.env.NEXT_PUBLIC_DEVNET_RPC
            ? { collateralMint: process.env.NEXT_PUBLIC_FORK_COLLATERAL_MINT, readingsProgram: process.env.NEXT_PUBLIC_READINGS_PROGRAM, rpcUrl: process.env.NEXT_PUBLIC_DEVNET_RPC }
            : undefined
        }
      />
    </Suspense>
  );
}
