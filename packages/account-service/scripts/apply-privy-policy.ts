// User step. Creates the spend policy in your Privy app. Needs PRIVY_APP_ID and PRIVY_APP_SECRET; prints the policy id.
//   PRIVY_APP_ID=... PRIVY_APP_SECRET=... node scripts/apply-privy-policy.ts
import { buildSpendPolicy } from "../src/privy-policy.ts";

const { PRIVY_APP_ID: id, PRIVY_APP_SECRET: secret } = process.env;
if (!id || !secret) throw new Error("Set PRIVY_APP_ID and PRIVY_APP_SECRET");
const r = await fetch("https://api.privy.io/v1/policies", {
  method: "POST",
  headers: { "content-type": "application/json", "privy-app-id": id, authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}` },
  body: JSON.stringify(buildSpendPolicy({ capUsd: 500 })),
});
console.log(r.status, await r.text());
