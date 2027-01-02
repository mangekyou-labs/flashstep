import { mock } from "node:test";
import { generateKeyPairSigner, address } from "@solana/kit";
import { syntheticId } from "@flashstep/predict-client";
import { planJob } from "../src/streamer-jobs.ts";
import { Sampler } from "../src/sampler.ts";
import { readingAddresses } from "../src/programs.ts";
import { fakeChain, encodeReading, MINT, MARKET, okEndpoint } from "./helpers.ts";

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
