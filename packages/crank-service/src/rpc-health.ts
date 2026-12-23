/**
 * Whether this host's RPCs still answer. A host can be alive and ticking while its RPC refuses every read (a public
 * RPC answers HTTP 429 for minutes at a time), and a leader like that settles nothing. The Coordinator uses this to
 * let the other host lead.
 */
import type { Chain } from "./chain.ts";

/** Refused passes in a row before the host counts as unwell. One pass is about 3 s, so a blip doesn't count. */
export const REFUSED_PASSES = 3;
/** Clean passes in a row before it counts as well again. More than it takes to fail, so the lead does not bounce. */
export const CLEAN_PASSES = 10;

export class RpcHealth {
  readonly #probes: (() => Promise<unknown>)[] = [];
  #refused = false;
  #run = 0;
  #well = true;

  /** The same chain, with its failed reads counted. The caller still sees every error. */
  watch(chain: Chain): Chain {
    const counted = <A extends unknown[], T>(read: (...a: A) => Promise<T>) => async (...a: A) => {
      try {
        return await read(...a);
      } catch (e) {
        this.#refused = true;
        throw e;
      }
    };
    const watched: Chain = {
      getAccountData: counted(chain.getAccountData),
      getLatestBlockhash: counted(chain.getLatestBlockhash),
      getRecentFees: counted(chain.getRecentFees),
      getSlot: counted(chain.getSlot),
      getClockUnix: counted(chain.getClockUnix),
      getRent: counted(chain.getRent),
    };
    // A standby reads almost nothing, so each pass also asks. The Clock is an account read, like nearly all the keeper's.
    this.#probes.push(watched.getClockUnix);
    return watched;
  }

  /** Call once per pass of the main loop: counts what failed since the last call, and says whether the host is well. */
  async pass(): Promise<boolean> {
    await Promise.allSettled(this.#probes.map(p => p()));
    const clean = !this.#refused;
    this.#refused = false;
    this.#run = clean === this.#well ? 0 : this.#run + 1;
    if (this.#run >= (this.#well ? REFUSED_PASSES : CLEAN_PASSES)) {
      this.#well = clean;
      this.#run = 0;
    }
    return this.#well;
  }
}
