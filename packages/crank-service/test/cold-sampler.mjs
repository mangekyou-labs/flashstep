import { mock } from "node:test";
import { generateKeyPairSigner, address } from "@solana/kit";
import { syntheticId } from "@flashstep/predict-client";
import { planJob } from "../src/streamer-jobs.ts";
import { Sampler } from "../src/sampler.ts";
import { readingAddresses } from "../src/programs.ts";
import { fakeChain, encodeReading, MINT, MARKET, okEndpoint } from "./helpers.ts";
import { windowKeeper } from "../src/window-keeper.ts";
import assert from "node:assert/strict";

export async function coldPlan(now = 2_000_000_000) {
  const stream = { id: syntheticId(MINT), mint: MINT, coin: "$TEST" };
  const plan = await planJob({ now, choice: "updown-15", stream, ids: { next: () => 123n } });
  return { ...plan, synthetic: true };
}

// Replay startup on a virtual clock, with the same transaction builder used by both hosts.
// The mock chain acknowledges finalization only after the endpoint receives the transaction.
export async function coldSample(key, delayMs) {
  const programId = address("4U54kANUpUePr2c758T1UjWjpjBoNVLu7SbA8PnSjiZh");
  const signer = await generateKeyPairSigner();
  const { reading } = await readingAddresses(programId, key);
  const pin = key.pinnedAt * 1000;
  let ms = pin - 120000 + delayMs;
  const now = () => Math.floor(ms / 1000);
  const sent = [];
  const history = [];
  let finalized = false;
  const endpoint = okEndpoint("mock", sent);
  const sampler = new Sampler({
    programId,
    signer,
    retainSampleLogs: true,
    endpoints: [
      {
        name: endpoint.name,
        send: async (wire) => {
          if (ms >= pin) finalized = true;
          return endpoint.send(wire);
        },
      },
    ],
    chain: fakeChain({
      getClockUnix: async () => now(),
      getAccountData: async (a) =>
        a === reading ? encodeReading({ ...key, opener: signer.address, finalized }) : new Uint8Array(100),
    }),
    pyth: {
      priceAccountAt: async (at) => {
        if (now() > at + 30) throw new Error("outside sponsored window");
        return MARKET;
      },
    },
    history: {
      updateNear: async (at) => {
        history.push(at);
        return null;
      },
    },
    sleep: async (n) => {
      ms += n;
    },
    slots: async function* () {
      for (let i = 0; i < 75; i++) {
        const slot = pin - 30000 + i * 400;
        if (slot < ms) continue;
        ms = slot;
        yield i + 1;
      }
      ms = Math.max(ms, pin);
    },
    log: (e) => {
      if (e.type === "late-failed") stop.abort();
    },
  });
  const stop = new AbortController();
  const clock = mock.method(Date, "now", () => ms);
  try {
    const result = await sampler.runLookback(key, stop.signal).catch((error) => {
      if (!stop.signal.aborted || !error.message.includes("stopped before")) throw error;
      return null;
    });
    return { result, history, unique: new Set(sent).size };
  } finally {
    clock.mock.restore();
  }
}

export async function recoverSplit(w, submit) {
  const unexpected = async () => {
    throw new Error("Unexpected RPC during recovery");
  };
  const advance = windowKeeper({
    submit,
    resolver: { address: MARKET },
    readingsProgram: MARKET,
    chain: { getAccountData: unexpected, getClockUnix: unexpected },
    log: () => {},
    getSlot: unexpected,
    yesHolders: unexpected,
  });
  assert.equal(await advance(w), true);
}

// Drive real keeper instructions on a virtual chain up to a lost Split payout response.
export async function settleTie(w, payout) {
  const { getAddressEncoder } = await import("@solana/kit");
  const { startPinnedAt } = w.plan.job;
  const market = address(w.plan.lookbacks[0].market);
  const accounts = new Map();
  const data = new Uint8Array(443);
  data.set(getAddressEncoder().encode(MARKET), 8);
  new DataView(data.buffer).setBigInt64(184, BigInt(startPinnedAt + 900), true);
  for (const { pinnedAt } of w.plan.lookbacks) {
    const { reading } = await readingAddresses(MARKET, { market, pinnedAt });
    accounts.set(reading, encodeReading({ market, mint: MINT, pinnedAt, opener: MARKET, median: 15n }));
  }
  let now = startPinnedAt - 120;
  const events = [];
  const advance = windowKeeper({
    resolver: { address: MARKET },
    readingsProgram: MARKET,
    log: () => {},
    chain: {
      getClockUnix: async () => now,
      getAccountData: async (a) => accounts.get(a) ?? (a === market ? null : new Uint8Array(72).fill(1)),
    },
    getSlot: async () => 44,
    yesHolders: async () => ({ slot: 44, holders: [{ owner: MINT, amount: 42n }] }),
    submit: async (window, proof, ixs) => {
      assert.ok(ixs.length);
      events.push(proof.action);
      if (proof.action === "payout") return payout(window.journal("payout"));
      if (proof.action === "create") accounts.set(market, data);
      if (proof.action === "settle") assert.equal(proof.winner, 2);
      const j = window.journal(proof.action);
      const sig = ["", "C", "S", "D"][events.length].repeat(88);
      await j.stage(sig, 99n, proof.winner);
      await j.confirm(sig);
      return sig;
    },
  });
  for (now of [startPinnedAt - 120, startPinnedAt, w.plan.endPinnedAt]) assert.equal(await advance(w), false);
  assert.deepEqual(events, ["create", "seed", "settle", "payout"]);
}
