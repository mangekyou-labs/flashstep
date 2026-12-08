import { describe, expect, it, vi } from "vitest";
import { loadSigner } from "../src/signer.ts";

const fake = () => vi.fn(async () => ({ address: "Sampler11111111111111111111111111111111111", isAvailable: async () => true }) as never);
const aws = JSON.stringify({ backend: "aws-kms", keyId: "k", publicKey: "p", region: "eu-west-1" });

describe("loadSigner: the sampler key lives in Solana Keychain, never in a file", () => {
  it("builds the signer from a Keychain backend config in the environment", async () => {
    const factory = fake();
    const s = await loadSigner({ CRANK_SIGNER: aws }, factory);
    expect(s.address).toBe("Sampler11111111111111111111111111111111111");
    expect(factory).toHaveBeenCalledWith(expect.objectContaining({ backend: "aws-kms", keyId: "k" }));
  });
  it("refuses to start without a signer config", async () => {
    await expect(loadSigner({}, fake())).rejects.toThrow(/CRANK_SIGNER/);
  });
  it("refuses a keypair file in any form", async () => {
    for (const cfg of [
      { backend: "memory", keypairPath: "/home/crank/id.json" },
      { backend: "aws-kms", keyId: "k", publicKey: "p", keyFile: "id.json" },
      { backend: "vault", nested: { privateKeyPath: "./k.json" } },
    ]) {
      await expect(loadSigner({ CRANK_SIGNER: JSON.stringify(cfg), CRANK_ALLOW_MEMORY_KEY: "1" }, fake())).rejects.toThrow(/keypair file/);
    }
  });
  it("allows the in-memory backend only when a local run opts in", async () => {
    const cfg = JSON.stringify({ backend: "memory", privateKey: "x" });
    await expect(loadSigner({ CRANK_SIGNER: cfg }, fake())).rejects.toThrow(/memory/);
    await expect(loadSigner({ CRANK_SIGNER: cfg, CRANK_ALLOW_MEMORY_KEY: "1" }, fake())).resolves.toBeDefined();
  });
  it("fails when the backend is unreachable", async () => {
    const factory = vi.fn(async () => ({ address: "x", isAvailable: async () => false }) as never);
    await expect(loadSigner({ CRANK_SIGNER: aws }, factory)).rejects.toThrow(/not available/);
  });
});
