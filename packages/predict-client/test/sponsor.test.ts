import { describe, expect, it } from "vitest";
import { koraStreamSponsor } from "../src/index.ts";

const PAYER = "11111111111111111111111111111112";

function recorder(result: unknown) {
  const calls: { method: string; authorization: string | null }[] = [];
  const fetchFn: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    calls.push({ method: body.method, authorization: new Headers(init?.headers).get("authorization") });
    return Response.json({ jsonrpc: "2.0", id: body.id, result });
  };
  return { calls, fetchFn };
}

describe("the browser's Kora sponsor", () => {
  it("sends the Privy token as a bearer header on discovery and co-signing", async () => {
    const r = recorder({ signer_address: PAYER, signed_transaction: "wire", signer_pubkey: PAYER });
    const sponsor = koraStreamSponsor("https://kora.example", r.fetchFn, async () => "tok");
    await sponsor.getFeePayer();
    await sponsor.coSign(PAYER as never, "wire");
    expect(r.calls).toEqual([
      { method: "getPayerSigner", authorization: "Bearer tok" },
      { method: "signTransaction", authorization: "Bearer tok" },
    ]);
  });

  it("asks for the token on every call, so a refreshed token is used", async () => {
    const r = recorder({ signer_address: PAYER });
    let n = 0;
    const sponsor = koraStreamSponsor("https://kora.example", r.fetchFn, async () => `tok${++n}`);
    await sponsor.getFeePayer();
    await sponsor.getFeePayer();
    expect(r.calls.map(c => c.authorization)).toEqual(["Bearer tok1", "Bearer tok2"]);
  });

  it("does not call Kora when the user is not signed in", async () => {
    const r = recorder({ signer_address: PAYER });
    const sponsor = koraStreamSponsor("https://kora.example", r.fetchFn, async () => null);
    await expect(sponsor.getFeePayer()).rejects.toThrow(/sign in/i);
    expect(r.calls).toEqual([]);
  });

  it("sends no authorization header when no token source is given", async () => {
    const r = recorder({ signer_address: PAYER });
    await koraStreamSponsor("https://kora.example", r.fetchFn).getFeePayer();
    expect(r.calls[0].authorization).toBeNull();
  });
});

describe("a claim's terms", () => {
  const ask = (result: unknown) => koraStreamSponsor("https://kora.example", recorder(result).fetchFn).getClaimTerms(PAYER as never, PAYER as never);

  it("are read from the gateway", async () => {
    expect(await ask({ missing: ["no"], refund_lamports: "1508950" })).toEqual({ missing: ["no"], refundLamports: 1_508_950n });
  });

  it.each([{}, { missing: [], refund_lamports: 5 }, { missing: [], refund_lamports: "-5" }, { missing: ["usdc"], refund_lamports: "5" }, { refund_lamports: "5" }])("are refused when malformed: %j", async result => {
    await expect(ask(result)).rejects.toThrow(/invalid/);
  });
});

describe("the sign-in token", () => {
  it("says the check failed, not that the Trader is signed out, when Privy errors", async () => {
    const sponsor = koraStreamSponsor("https://sponsor.example", fetch, async () => { throw new Error("Too many requests"); });
    await expect(sponsor.getFeePayer()).rejects.toThrow("Your sign-in could not be checked");
    await expect(koraStreamSponsor("https://sponsor.example", fetch, async () => null).getFeePayer()).rejects.toThrow("Sign in to use the demo fee sponsor.");
  });
});
