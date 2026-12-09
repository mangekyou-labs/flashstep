/**
 * Two Crank hosts, one leader. Each host ticks every few seconds: it writes its own heartbeat, and the
 * leader also writes the leader heartbeat. A standby takes over the Market keeper jobs when the leader
 * heartbeat is older than HEARTBEAT_STALE_S. The leader heartbeat is what Traders' "Crank delayed" banner
 * and the Telegram alert read, and no new markets open while it is stale.
 */
export const HEARTBEAT_STALE_S = 15;

export type HeartbeatStatus = {
  /** unix s per host, last tick */
  hosts: Record<string, number>;
  leaderHost: string | null;
  /** unix s of the last leader tick, null if there never was one */
  leaderBeatAt: number | null;
};

export interface HeartbeatStore {
  read(): Promise<HeartbeatStatus>;
  /** Records a tick; `leading` also moves the leader heartbeat. */
  write(host: string, at: number, leading: boolean): Promise<void>;
}

export function memoryHeartbeatStore(): HeartbeatStore {
  const s: HeartbeatStatus = { hosts: {}, leaderHost: null, leaderBeatAt: null };
  return {
    read: async () => structuredClone(s),
    write: async (host, at, leading) => {
      s.hosts[host] = at;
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

  constructor(c: { host: string; store: HeartbeatStore; now: () => number; staleS?: number }) {
    this.#c = { staleS: HEARTBEAT_STALE_S, ...c };
  }

  /**
   * A fresh leader keeps the job, whichever host it is, so a returning old leader stands by. With no fresh
   * leader the host claims it. Two hosts claiming in the same instant is harmless: a duplicate resolve fails.
   */
  async tick(): Promise<Role> {
    const { host, store, now, staleS } = this.#c;
    const t = now();
    const s = await store.read();
    const leaderFresh = s.leaderBeatAt !== null && t - s.leaderBeatAt <= staleS;
    const lead = leaderFresh ? s.leaderHost === host : true;
    await store.write(host, t, lead);
    return lead ? "leader" : "standby";
  }

  async canOpenMarkets(): Promise<boolean> {
    const s = await this.#c.store.read();
    return s.leaderBeatAt !== null && this.#c.now() - s.leaderBeatAt <= this.#c.staleS;
  }
}
