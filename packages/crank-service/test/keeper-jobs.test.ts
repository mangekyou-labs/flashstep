import { DEVNET_MUSDC, marketPda } from "@flashstep/predict-client";
import { type Address, address, generateKeyPairSigner, getAddressEncoder, type Instruction } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { Coordinator, HEARTBEAT_STALE_S, memoryHeartbeatStore } from "../src/heartbeat.ts";
import { type MarketJob, advanceMarket } from "../src/keeper-jobs.ts";
import { MarketKeeper } from "../src/keeper.ts";
import { readingAddresses } from "../src/programs.ts";
import { encodeReading, MINT } from "./helpers.ts";

const READINGS = address("4U54kANUpUePr2c758T1UjWjpjBoNVLu7SbA8PnSjiZh");
const T0 = 1_800_000_000;
const job: MarketJob = { marketId: 9n, coin: "$X", startPinnedAt: T0 + 400, windowMin: 5 };
const END = T0 + 400 + 300 + 30;

function marketAccount(authority: Address, endTs: number, resolved: boolean): Uint8Array {
  const b = new Uint8Array(443);
  const v = new DataView(b.buffer);
  b.set(getAddressEncoder().encode(authority), 8);
  v.setBigInt64(184, BigInt(endTs), true);
  v.setBigUint64(192, 1n, true);
  b[312] = resolved ? 1 : 0;
  return b;
}

/** Two hosts, one resolver key, one shared chain. Each host records its own sends; a send on a resolved market fails as Predict would. */
async function twoHosts() {
  const resolver = await generateKeyPairSigner();
  const market = await marketPda(9n);
  const accounts = new Map<string, Uint8Array>([[market, marketAccount(resolver.address, T0 + 700, false)]]);
  for (const [p, median] of [[T0 + 400, 1_000n], [END, 1_400n]] as const) {
    const a = await readingAddresses(READINGS, { market, pinnedAt: p });
    accounts.set(a.reading, encodeReading({ market, mint: MINT, pinnedAt: p, opener: resolver.address, median }));
  }
  let now = T0 + 735;
  const store = memoryHeartbeatStore();
  const host = (name: string) => {
    const sent: Instruction[][] = [];
    const keeper = new MarketKeeper({
      resolver, readingsProgram: READINGS, collateralMint: DEVNET_MUSDC,
      chain: { getAccountData: async a => accounts.get(a) ?? null, getClockUnix: async () => now },
      send: async ixs => {
        if (accounts.get(market)![312] === 1) throw new Error("MarketAlreadyResolved");
        sent.push(ixs);
        accounts.set(market, marketAccount(resolver.address, T0 + 700, true));
      },
      log: () => {},
    });
    return { name, sent, keeper, coord: new Coordinator({ host: name, store, now: () => now }) };
  };
  return { a: host("a"), b: host("b"), advance: (s: number) => (now += s) };
}

describe("killing the leader mid-game-day", () => {
  it("the standby does nothing while the leader lives, and resolves once the leader's heartbeat stops", async () => {
    const w = await twoHosts();
    expect(await w.a.coord.tick()).toBe("leader");
    expect(await w.b.coord.tick()).toBe("standby");
    await advanceMarket(w.b.keeper, "standby", job);
    expect(w.b.sent).toHaveLength(0);

    // leader host `a` dies here: it never ticks again
    w.advance(HEARTBEAT_STALE_S + 1);
    const role = await w.b.coord.tick();
    expect(role).toBe("leader");
    await advanceMarket(w.b.keeper, role, job);
    expect(w.b.sent).toHaveLength(1);
    expect(w.a.sent).toHaveLength(0);
  });

  it("if the old leader wakes and resolves too, the duplicate is harmless", async () => {
    const w = await twoHosts();
    await w.a.coord.tick();
    await advanceMarket(w.a.keeper, "leader", job);
    await expect(advanceMarket(w.b.keeper, "leader", job)).resolves.toBeUndefined();
    expect(w.a.sent.length + w.b.sent.length).toBe(1);
  });
});
