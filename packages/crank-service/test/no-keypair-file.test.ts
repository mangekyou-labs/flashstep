import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("no keypair file sits on the host", () => {
  it("the service source never reads a file for a key", () => {
    const dir = path.resolve(import.meta.dirname, "../src");
    for (const f of readdirSync(dir)) {
      const src = readFileSync(path.join(dir, f), "utf8");
      expect(src, f).not.toMatch(/createMemorySignerFromKeypairFile|signerFromFile|createKeyPairSignerFromBytes|id\.json/);
      // the only files it reads are the lookback and market schedules
      const reads = [...src.matchAll(/readFileSync\(([^)]*)\)/g)].map(m => m[1]);
      if (f === "main.ts") expect(reads).toEqual(['need("CRANK_SCHEDULE"']);
      else if (f === "host-main.ts") expect(reads).toEqual(['need("CRANK_SCHEDULE"', 'need("KEEPER_SCHEDULE"']);
      else if (f === "keeper-main.ts") expect(reads).toEqual(['need("KEEPER_SCHEDULE"']);
      else if (f === "topup.ts") expect(reads).toEqual(["f(m)"]); // the published Split snapshots, never a key
      else expect(reads, f).toEqual([]);
    }
  });
});
