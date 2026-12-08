/**
 * The sampler key. It only pays fees, and it lives in Solana Keychain (a KMS, Vault or an MPC
 * custodian). No code path here reads a keypair file; a config that names one is refused.
 */
import { createKeychainSigner, type KeychainSignerConfig } from "@solana/keychain";

export type SamplerSigner = Awaited<ReturnType<typeof createKeychainSigner>> & {
  address: string;
  isAvailable(): Promise<boolean>;
};
type Factory = (config: KeychainSignerConfig) => Promise<SamplerSigner>;

const FILE_KEY = /key.?pair|key.?file|private.?key.?path|\bpath\b|file/i;

function assertNoKeypairFile(value: unknown, at = "CRANK_SIGNER"): void {
  if (value === null || typeof value !== "object") return;
  for (const [k, v] of Object.entries(value)) {
    if (FILE_KEY.test(k)) throw new Error(`${at}.${k}: refusing a keypair file on the host; use a Keychain backend`);
    assertNoKeypairFile(v, `${at}.${k}`);
  }
}

/**
 * `CRANK_SIGNER` is the JSON of a Keychain config, e.g. `{"backend":"aws-kms","keyId":"...","publicKey":"...","region":"..."}`.
 * The `memory` backend (a key in process memory) is for local and fork runs and needs `CRANK_ALLOW_MEMORY_KEY=1`.
 */
export async function loadSigner(
  env: Record<string, string | undefined>,
  factory: Factory = createKeychainSigner as unknown as Factory,
): Promise<SamplerSigner> {
  const raw = env.CRANK_SIGNER;
  if (!raw) throw new Error("CRANK_SIGNER is not set: give the Keychain backend config as JSON");
  const config = JSON.parse(raw) as KeychainSignerConfig;
  assertNoKeypairFile(config);
  if (config.backend === "memory" && env.CRANK_ALLOW_MEMORY_KEY !== "1")
    throw new Error("the memory backend keeps the key in this process; set CRANK_ALLOW_MEMORY_KEY=1 for local runs only");
  const signer = await factory(config);
  if (!(await signer.isAvailable())) throw new Error(`signer backend ${config.backend} is not available`);
  return signer;
}
