import { createSolanaRpc, getBase64Encoder } from "@solana/kit";
import { streamMarketCatalog } from "./catalog.ts";
import { createBudget } from "./budget.ts";
import { loadConfig } from "./config.ts";
import { startGateway } from "./gateway.ts";

const c = loadConfig(process.env);
const rpc = createSolanaRpc(c.devnetRpc);

await startGateway({
  ...c,
  budget: createBudget(c.budget),
  findMarket: streamMarketCatalog({
    jobsFile: c.jobsFile,
    collateralMint: c.collateralMint,
    authorities: c.authorities,
    claimGraceSecs: c.claimGraceSecs,
    chain: {
      async getAccount(a) {
        const { value } = await rpc.getAccountInfo(a, { encoding: "base64", commitment: "confirmed" }).send({ abortSignal: AbortSignal.timeout(10_000) });
        return value ? { owner: value.owner, data: Uint8Array.from(getBase64Encoder().encode(value.data[0])) } : null;
      },
    },
  }),
  now: () => Date.now() / 1000,
});
console.log(`kora-gateway listening on :${c.port}`);
