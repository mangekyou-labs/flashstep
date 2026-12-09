import {
  generateKeyPairSigner, getBase64EncodedWireTransaction, getBase64Encoder, getCompiledTransactionMessageDecoder, getCompiledTransactionMessageEncoder,
  getTransactionDecoder, getTransactionEncoder, partiallySignTransaction, type Blockhash,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import { checkKoraCosign } from "./kora-check";

const koraUrl = "https://kora.example";
const blockhash = {
  blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k" as Blockhash,
  lastValidBlockHeight: 1n,
};

describe("the Privy and Kora rehearsal check", () => {
  it("passes a v0 memo with verified signatures from Privy and the selected Kora payer", async () => {
    const [privy, kora] = await Promise.all([generateKeyPairSigner(), generateKeyPairSigner()]);
    const methods: string[] = [];
    const feePayer = await checkKoraCosign({
      koraUrl,
      trader: privy.address,
      getBlockhash: async () => blockhash,
      sign: async (wire, chain) => {
        expect(chain).toBe("solana:devnet");
        const tx = getTransactionDecoder().decode(wire);
        expect(getCompiledTransactionMessageDecoder().decode(tx.messageBytes).version).toBe(0);
        expect(tx.signatures[kora.address]).toBeNull();
        return Uint8Array.from(getTransactionEncoder().encode(await partiallySignTransaction([privy.keyPair], tx)));
      },
      fetchFn: async (url, init) => {
        expect(url).toBe(koraUrl);
        const request = JSON.parse(String(init?.body));
        methods.push(request.method);
        if (request.method === "getPayerSigner") {
          return Response.json({ jsonrpc: "2.0", id: request.id, result: { signer_address: kora.address } });
        }
        expect(request.params.signer_key).toBe(kora.address);
        const tx = getTransactionDecoder().decode(getBase64Encoder().encode(request.params.transaction));
        const signed = await partiallySignTransaction([kora.keyPair], tx);
        return Response.json({ jsonrpc: "2.0", id: request.id, result: {
          signed_transaction: getBase64EncodedWireTransaction(signed), signer_pubkey: kora.address,
        } });
      },
    });
    expect(feePayer).toBe(kora.address);
    expect(methods).toEqual(["getPayerSigner", "signTransaction"]);
  });

  it("stops before asking Kora to co-sign if Privy leaves its slot empty", async () => {
    const [privy, kora] = await Promise.all([generateKeyPairSigner(), generateKeyPairSigner()]);
    const methods: string[] = [];
    await expect(checkKoraCosign({
      koraUrl,
      trader: privy.address,
      getBlockhash: async () => blockhash,
      sign: async wire => wire,
      fetchFn: async (_url, init) => {
        const { id, method } = JSON.parse(String(init?.body));
        methods.push(method);
        return Response.json({ jsonrpc: "2.0", id, result: { signer_address: kora.address } });
      },
    })).rejects.toThrow("Privy did not sign the original v0 memo");
    expect(methods).toEqual(["getPayerSigner"]);
  });

  it.each([
    ["HTTP error", "HTTP 503"],
    ["unparseable response", "invalid response"],
    ["wrong request ID", "invalid response"],
    ["RPC error", "node refused sponsorship"],
    ["missing result", "no result"],
    ["missing wire", "invalid co-sign result"],
    ["wrong fee payer", "invalid co-sign result"],
    ["malformed wire", "invalid signed transaction"],
    ["changed memo", "changed the v0 memo"],
    ["missing Privy signature", "did not preserve the verified Privy signature"],
    ["missing Kora signature", "did not provide a valid fee-payer signature"],
    ["invalid Kora signature", "did not provide a valid fee-payer signature"],
  ])("rejects %s instead of reporting a pass", async (failure, message) => {
    const [privy, kora] = await Promise.all([generateKeyPairSigner(), generateKeyPairSigner()]);
    await expect(checkKoraCosign({
      koraUrl,
      trader: privy.address,
      getBlockhash: async () => blockhash,
      sign: async wire => {
        const tx = getTransactionDecoder().decode(wire);
        return Uint8Array.from(getTransactionEncoder().encode(await partiallySignTransaction([privy.keyPair], tx)));
      },
      fetchFn: async (_url, init) => {
        const { id, method, params } = JSON.parse(String(init?.body));
        const envelope = { jsonrpc: "2.0", id };
        if (method === "getPayerSigner") return Response.json({ ...envelope, result: { signer_address: kora.address } });
        if (failure === "HTTP error") return new Response(null, { status: 503 });
        if (failure === "unparseable response") return new Response("<html>");
        if (failure === "wrong request ID") return Response.json({ ...envelope, id: 99 });
        if (failure === "RPC error") return Response.json({ ...envelope, error: { code: -32000, message: "node refused sponsorship" } });
        if (failure === "missing result") return Response.json(envelope);
        const result = (transaction?: string, signer = kora.address) =>
          Response.json({ ...envelope, result: { signed_transaction: transaction, signer_pubkey: signer } });
        if (failure === "missing wire") return result();
        if (failure === "malformed wire") return result("AAAA");
        if (failure === "wrong fee payer") return result(params.transaction, privy.address);
        const tx = getTransactionDecoder().decode(getBase64Encoder().encode(params.transaction));
        if (failure === "missing Kora signature") return result(params.transaction);
        if (failure === "changed memo") {
          const msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
          if (msg.version !== 0) throw new Error("Expected a v0 transaction.");
          const [ix] = msg.instructions;
          const messageBytes = getCompiledTransactionMessageEncoder().encode({ ...msg, instructions: [{ ...ix, data: Uint8Array.of(1) }] });
          const changed = await partiallySignTransaction([privy.keyPair, kora.keyPair], { ...tx, messageBytes: messageBytes as typeof tx.messageBytes });
          return result(getBase64EncodedWireTransaction(changed));
        }
        const signed = await partiallySignTransaction([kora.keyPair], tx);
        const signatures = { ...signed.signatures };
        if (failure === "missing Privy signature") signatures[privy.address] = null;
        else signatures[kora.address] = signatures[privy.address];
        return result(getBase64EncodedWireTransaction({ ...signed, signatures }));
      },
    })).rejects.toThrow(message);
  });
});
