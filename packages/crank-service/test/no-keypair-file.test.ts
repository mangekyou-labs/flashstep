import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("no keypair file sits on the host", () => {
  it("the service source never reads a file for a key", () => {
    const dir = path.resolve(import.meta.dirname, "../src");
    const fileReads: Record<string, string[]> = {
      "host-main.ts": ['need("CRANK_SCHEDULE"', 'need("KEEPER_SCHEDULE"'],
      "jobs-file.ts": ['path, "utf8"'],
      "keeper-main.ts": ['need("KEEPER_SCHEDULE"'],
      "main.ts": ['need("CRANK_SCHEDULE"'],
      "pair-inputs.ts": ['join(dir, `${mint}-${pinnedAt}.json`'],
      "streamer-jobs.ts": ['path(k'],
      "topup.ts": ['path, "utf8"', 'path, "utf8"'],
    };
    for (const f of readdirSync(dir)) {
      const src = readFileSync(path.join(dir, f), "utf8");
      expect(src, f).not.toMatch(/createMemorySignerFromKeypairFile|signerFromFile|createKeyPairSignerFromBytes|id\.json/);
      const reads = [...src.matchAll(/\breadFile(?:Sync)?\(([^)]*)\)/g)].map(m => m[1]);
      expect(reads, f).toEqual(fileReads[f] ?? []);
    }
  });
});
