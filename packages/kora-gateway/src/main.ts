import { type Address, createSolanaRpc, getBase64Encoder } from "@solana/kit";
import { TOKEN_PROGRAM, tokenAmount } from "@flashstep/predict-client";
import { streamMarketCatalog } from "./catalog.ts";
import { createBudget } from "./budget.ts";
import { loadConfig } from "./config.ts";
import { startGateway } from "./gateway.ts";
import { createPrivyVerifier } from "./privy.ts";

const c = loadConfig(process.env);
const rpc = createSolanaRpc(c.devnetRpc);

const chain = {
  async getAccount(a: Address) {
    const { value } = await rpc.getAccountInfo(a, { encoding: "base64", commitment: "confirmed" }).send({ abortSignal: AbortSignal.timeout(10_000) });
    return value ? { owner: value.owner, data: Uint8Array.from(getBase64Encoder().encode(value.data[0])) } : null;
  },
};

await startGateway({
  ...c,
  authenticate: createPrivyVerifier({ appId: c.privyAppId, verificationKey: c.privyVerificationKey }),
  accountExists: async a => (await chain.getAccount(a)) !== null,
  async tokenBalance(a) {
    const account = await chain.getAccount(a);
    return account?.owner === TOKEN_PROGRAM ? tokenAmount(account.data) : 0n;
  },
  budget: createBudget(c.budget),
  findMarket: streamMarketCatalog({
    jobsFile: c.jobsFile,
    collateralMint: c.collateralMint,
    authorities: c.authorities,
    chain,
  }),
  now: () => Date.now() / 1000,
});
console.log(`kora-gateway listening on :${c.port}`);
