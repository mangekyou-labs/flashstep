import { createBroadcastCatalog } from "./broadcast.ts";
import { syntheticOpener } from "./synthetic.ts";
import { post, valid } from "./window-post.ts";
import type { PlannedJob } from "./streamer-jobs.ts";
import type { ClusterVerdict } from "./devnet.ts";

export function windowStreamer(c: {
  origin: string;
  token: string;
  cluster(): Promise<ClusterVerdict>;
  now(): number;
  ids: { next(): bigint };
}) {
  if (!valid(c)) throw new Error("Invalid Streamer Worker configuration");
  const call = (op: string, data: Record<string, unknown> = {}, ms = 5000) => post(c, "/streamer", { op, ...data }, ms);
  let cache: Promise<Awaited<ReturnType<typeof snapshot>>> | undefined;
  let until = 0;
  async function snapshot() {
    const { plans, records } = await call("catalog");
    if (!Array.isArray(plans) || !Array.isArray(records)) throw new Error("Invalid catalog");
    const splits = new Map(),
      pairs = new Map();
    for (const { kind, key, body } of records) {
      if (kind === "split")
        splits.set(
          key,
          JSON.parse(body, (k, v) => (k === "shares" || k === "paid" ? BigInt(v) : v)),
        );
      if (kind === "pair") pairs.set(key, JSON.parse(body));
    }
    return { plans: plans as PlannedJob[], splits, pairs };
  }
  const read = () => {
    if (!cache || Date.now() >= until) {
      until = Date.now() + 1000;
      cache = snapshot();
    }
    return cache;
  };
  const jobs = async () => (await read()).plans;
  const broadcast = createBroadcastCatalog({
    jobs,
    isSplit: async (key) => (await read()).splits.has(key),
    pairStore: { load: async (key) => (await read()).pairs.get(key) ?? null },
    topUps: { load: async (key) => (await read()).splits.get(key) ?? null },
  });
  async function open(body: unknown) {
    if ((body as { window?: unknown } | null)?.window !== 15)
      return { opened: false, reason: "bad-request", message: "Only 15-minute rehearsals are enabled" } as const;
    const request = crypto.randomUUID();
    const mint = (body as { mint: string }).mint;
    let grant: unknown;
    return syntheticOpener({
      jobs,
      now: c.now,
      ids: c.ids,
      async cluster() {
        const verdict = await c.cluster();
        if (verdict !== "devnet") return verdict;
        grant = (await call("prepare", { request, mint }, 95000)).grant;
        if (typeof grant !== "string") throw new Error("Host readiness not confirmed");
        return verdict;
      },
      async append(plan) {
        const result = await call("publish", { request, grant, plan });
        if (result.request !== request) throw new Error("Missing publication receipt");
        cache = undefined;
      },
    })(body);
  }
  return { open, broadcast };
}
