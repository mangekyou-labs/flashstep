import { TOKEN_PROGRAM, tokenAmount } from "@flashstep/predict-client";
import { streamMarketCatalog } from "./catalog.ts";
import { createBudget } from "./budget.ts";
import { gatewayChain } from "./chain.ts";
import { claimTermsReader } from "./claim-terms.ts";
import { loadConfig } from "./config.ts";
import { startGateway } from "./gateway.ts";
import { createPrivyVerifier } from "./privy.ts";

const c = loadConfig(process.env);
const chain = gatewayChain(c.devnetRpc);
const now = () => Date.now() / 1000;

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
  claimTerms: claimTermsReader({ payer: c.payer, chain, now, log: e => console.log(JSON.stringify(e)) }),
  now,
});
console.log(`kora-gateway listening on :${c.port}`);
