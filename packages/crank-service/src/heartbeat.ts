/**
 * Two Crank hosts, one leader. Each host ticks every few seconds: it writes its own heartbeat, and the
 * leader also writes the leader heartbeat. A standby takes over the Market keeper jobs when the leader
 * heartbeat is older than HEARTBEAT_STALE_S. The leader heartbeat is what Traders' "Crank delayed" banner
 * and the Telegram alert read, and no new markets open while it is stale.
 * A leader whose RPC refuses it can settle nothing, so it stops leading if the other host is alive and well.
 */
export const HEARTBEAT_STALE_S = 15;

export type HeartbeatStatus = {
  /** unix s per host, last tick */
  hosts: Record<string, number>;
  leaderHost: string | null;
  /** unix s of the last leader tick, null if there never was one */
  leaderBeatAt: number | null;
  /** Hosts whose RPCs were refusing them at their last tick. Missing on a board older than this field. */
  unwell?: Record<string, boolean>;
};

export interface HeartbeatStore {
  read(): Promise<HeartbeatStatus>;
  /** Records a tick; `leading` also moves the leader heartbeat. `well` is false when the host's RPCs refuse it. */
  write(host: string, at: number, leading: boolean, well?: boolean): Promise<void>;
}

export function memoryHeartbeatStore(): HeartbeatStore {
  const s: HeartbeatStatus = { hosts: {}, leaderHost: null, leaderBeatAt: null, unwell: {} };
  return {
    read: async () => structuredClone(s),
    write: async (host, at, leading, well = true) => {
      s.hosts[host] = at;
      s.unwell = { ...s.unwell, [host]: !well };
      if (leading) {
        s.leaderHost = host;
        s.leaderBeatAt = at;
      }
    },
  };
}

export type Role = "leader" | "standby";

export class Coordinator {
  readonly #c: { host: string; store: HeartbeatStore; now: () => number; staleS: number };
  /** It leads though refused, because the host that looked better never claimed the lead. Kept until its RPCs answer. */
  #lastResort = false;

  constructor(c: { host: string; store: HeartbeatStore; now: () => number; staleS?: number }) {
    this.#c = { staleS: HEARTBEAT_STALE_S, ...c };
  }

  /**
   * A fresh leader keeps the job, whichever host it is, so a returning old leader stands by. With no fresh
   * leader the host claims it. Two hosts claiming in the same instant is harmless: a duplicate resolve fails.
   * `well` is false when this host's RPCs refuse it: it then leaves the lead to a live, well host. If that host has
   * not claimed it after twice the stale time, this one does, because a refused leader is better than none. It then
   * keeps the lead: the other host may be refused too, on a board that does not say so.
   */
  async tick(well = true): Promise<Role> {
    const { host, store, now, staleS } = this.#c;
    const t = now();
    const s = await store.read();
    const leaderAge = s.leaderBeatAt === null ? Infinity : t - s.leaderBeatAt;
    const betterHost = !well && Object.entries(s.hosts).some(([h, at]) => h !== host && t - at <= staleS && !s.unwell?.[h]);
    const lead = leaderAge <= staleS ? s.leaderHost === host && (!betterHost || this.#lastResort) : !betterHost || leaderAge > 2 * staleS;
    this.#lastResort = lead && betterHost;
    await store.write(host, t, lead, well);
    return lead ? "leader" : "standby";
  }

  async canOpenMarkets(): Promise<boolean> {
    const s = await this.#c.store.read();
    return s.leaderBeatAt !== null && this.#c.now() - s.leaderBeatAt <= this.#c.staleS;
  }
}
