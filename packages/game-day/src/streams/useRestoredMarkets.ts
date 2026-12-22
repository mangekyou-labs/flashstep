import { useEffect, useMemo, useState } from "react";
import type { BroadcastStream } from "./broadcast";
import type { ConsoleClient } from "./console-client";

/** Looks up held rehearsal markets, and refreshes them for the Split top-up. They stay for the session, so a claimed one keeps its result. */
export function useRestoredMarkets(client: Pick<ConsoleClient, "market"> | null, ids: string[], wallet: string | undefined): BroadcastStream[] {
  const [found, setFound] = useState<{ wallet?: string; byId: Record<string, BroadcastStream> }>({ byId: {} });
  const key = ids.join(",");
  useEffect(() => {
    if (!client || !key) return;
    let active = true;
    const refresh = () => key.split(",").forEach(id => void client.market(id).then(stream => {
      if (active && stream) setFound(prev => ({ wallet, byId: { ...(prev.wallet === wallet ? prev.byId : {}), [id]: stream } }));
    }).catch(() => {}));
    refresh();
    const timer = setInterval(refresh, 30_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [client, key, wallet]);
  return useMemo(() => found.wallet === wallet ? Object.values(found.byId) : [], [found, wallet]);
}
