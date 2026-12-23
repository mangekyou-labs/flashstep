import type { Address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import type { Chain } from "../src/chain.ts";
import { CLEAN_PASSES, REFUSED_PASSES, RpcHealth } from "../src/rpc-health.ts";

const KEY = "SysvarC1ock11111111111111111111111111111111" as Address;

function rpc() {
  const state = { probe: true, reads: true };
  const chain = {
    getAccountData: async () => {
      if (!state.reads) throw new Error("HTTP 429");
      return null;
    },
    getClockUnix: async () => {
      if (!state.probe) throw new Error("HTTP 429");
      return 1;
    },
  } as unknown as Chain;
  return { state, chain };
}
const passes = async (h: RpcHealth, n: number) => {
  let well = true;
  for (let i = 0; i < n; i++) well = await h.pass();
  return well;
};

describe("whether this host's RPCs answer", () => {
  it("one refused pass is not enough, several in a row are", async () => {
    const { state, chain } = rpc();
    const h = new RpcHealth();
    h.watch(chain);
    state.probe = false;
    expect(await passes(h, REFUSED_PASSES - 1)).toBe(true);
    expect(await h.pass()).toBe(false);
  });

  it("counts the keeper's own refused reads, even when the probe gets through", async () => {
    const { state, chain } = rpc();
    const h = new RpcHealth();
    const watched = h.watch(chain);
    state.reads = false;
    let well = true;
    for (let i = 0; i < REFUSED_PASSES; i++) {
      await expect(watched.getAccountData(KEY)).rejects.toThrow(/429/); // the keeper still sees the error
      well = await h.pass();
    }
    expect(well).toBe(false);
  });

  it("is well again only after a run of clean passes, so the lead does not bounce", async () => {
    const { state, chain } = rpc();
    const h = new RpcHealth();
    h.watch(chain);
    state.probe = false;
    await passes(h, REFUSED_PASSES);
    state.probe = true;
    expect(await passes(h, CLEAN_PASSES - 1)).toBe(false);
    expect(await h.pass()).toBe(true);
  });

  it("any one of the watched RPCs failing counts", async () => {
    const good = rpc();
    const bad = rpc();
    const h = new RpcHealth();
    h.watch(good.chain);
    h.watch(bad.chain);
    bad.state.probe = false;
    expect(await passes(h, REFUSED_PASSES)).toBe(false);
  });
});
