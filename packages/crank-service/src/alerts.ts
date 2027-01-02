/** Telegram alerts: an empty 5-second slice, a heartbeat older than 15 s, a resolve not sent within 2 minutes. Each fires once per incident. */
import { HEARTBEAT_STALE_S, type HeartbeatStatus } from "./heartbeat.ts";
import type { TopUpShort } from "./keeper.ts";
import type { SamplerEvent } from "./sampler.ts";

export const RESOLVE_DEADLINE_S = 120;
/** A 5-second slice is about 12 slots. */
export const SLICE_SLOTS = 12;

export type Notifier = (text: string) => Promise<void>;

export function telegramNotifier(c: { token: string; chatId: string; fetch?: typeof fetch }): Notifier {
  const f = c.fetch ?? fetch;
  return async text => {
    const res = await f(`https://api.telegram.org/bot${c.token}/sendMessage`, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: c.chatId, text }),
    });
    if (!res.ok) throw new Error(`telegram answered ${res.status}`);
  };
}

export class AlertMonitor {
  readonly #c: { notify: Notifier; now: () => number; staleS: number; resolveS: number; sliceSlots: number };
  readonly #pending: Promise<void>[] = [];
  readonly #fired = new Set<string>();
  readonly #slices = new Map<string, { index: number; covered: boolean }>();
  readonly #resolves = new Map<string, number>();

  constructor(c: { notify: Notifier; now: () => number; staleS?: number; resolveS?: number; sliceSlots?: number }) {
    this.#c = { staleS: HEARTBEAT_STALE_S, resolveS: RESOLVE_DEADLINE_S, sliceSlots: SLICE_SLOTS, ...c };
  }

  #fire(key: string, text: string) {
    if (this.#fired.has(key)) return;
    this.#fired.add(key);
    this.#pending.push(this.#c.notify(text).catch(() => void this.#fired.delete(key))); // retry on the next check if Telegram failed
  }

  /** Wait for alerts in flight (tests, shutdown). */
  async flush() {
    await Promise.all(this.#pending.splice(0));
  }

  /** Feed each Sampler event of one lookback. A slice with no accepted Sample, once the next slice starts, alerts. */
  onSamplerEvent(market: string, e: SamplerEvent) {
    if (e.type === "late-failed") this.#fire(`late:${market}`, `Crank: a Reading on ${market} missed its Pyth price and could not be finalized late (${e.error}). Still trying.`);
    if (e.type !== "sent" && e.type !== "skipped") return;
    const index = Math.floor(e.slot / this.#c.sliceSlots);
    const covered = e.type === "skipped" || e.ok.length > 0;
    const cur = this.#slices.get(market);
    if (cur && cur.index !== index) {
      if (!cur.covered) this.#fire(`slice:${market}:${cur.index}`, `Crank: empty 5-second slice on ${market} (slice ${cur.index}, no Sample landed).`);
      this.#slices.set(market, { index, covered });
    } else if (cur) cur.covered ||= covered;
    else this.#slices.set(market, { index, covered });
  }

  /** The resolver's wallet cannot cover a Split top-up. */
  onTopUpShort(e: TopUpShort) {
    this.#fire(`topup:${e.market}:${e.needed}`, `Crank: ${e.message}. Fund the resolver; it is retried on every pass.`);
  }

  expectResolve(market: string, endPinnedAt: number) {
    this.#resolves.set(market, endPinnedAt);
  }

  resolveSent(market: string) {
    this.#resolves.delete(market);
  }

  /** Call every few seconds with the heartbeat status. */
  async check(s: HeartbeatStatus) {
    const t = this.#c.now();
    for (const [host, at] of Object.entries(s.hosts)) {
      const key = `beat:${host}`;
      if (t - at > this.#c.staleS) this.#fire(`${key}:${at}`, `Crank: host ${host} heartbeat is ${t - at} s old (limit ${this.#c.staleS} s).`);
    }
    for (const [market, end] of this.#resolves) {
      if (t - end > this.#c.resolveS) this.#fire(`resolve:${market}`, `Crank: resolve for ${market} not sent ${t - end} s after its end Reading (limit ${this.#c.resolveS} s).`);
    }
    await this.flush();
  }
}
