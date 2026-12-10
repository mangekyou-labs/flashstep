import {
  generateKeyPairSigner, getBase64EncodedWireTransaction, getBase64Encoder, getCompiledTransactionMessageDecoder, getCompiledTransactionMessageEncoder,
  getTransactionDecoder, getTransactionEncoder, partiallySignTransaction, type Blockhash, type KeyPairSigner,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import { checkKoraCosign } from "./kora-check";

const koraUrl = "https://kora.example";
const blockhash = {
  blockhash: "EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k" as Blockhash,
  lastValidBlockHeight: 1n,
};

function decodeWire(transaction: string) {
  return getTransactionDecoder().decode(getBase64Encoder().encode(transaction));
}

function cosignResult(id: number, signer: string, transaction?: string) {
  return Response.json({ jsonrpc: "2.0", id, result: { signed_transaction: transaction, signer_pubkey: signer } });
}

type KoraFailure = {
  name: string;
  error: string;
  respond: (input: { id: number; transaction: string; privy: KeyPairSigner; kora: KeyPairSigner }) => Response | Promise<Response>;
};

describe("the Privy and Kora rehearsal check", () => {
  it("passes a v0 memo with verified signatures from Privy and the selected Kora payer", async () => {
    const [privy, kora] = await Promise.all([generateKeyPairSigner(), generateKeyPairSigner()]);
    const methods: string[] = [];
    const feePayer = await checkKoraCosign({
      koraUrl,
      trader: privy.address,
      getBlockhash: async () => blockhash,
      getAuthToken: async () => "privy-token",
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
        expect(new Headers(init?.headers).get("authorization")).toBe("Bearer privy-token");
        methods.push(request.method);
        if (request.method === "getPayerSigner") {
          return Response.json({ jsonrpc: "2.0", id: request.id, result: { signer_address: kora.address } });
        }
        expect(request.method).toBe("signTransaction");
        expect(request.params).toMatchObject({ signer_key: kora.address, sig_verify: false });
        const tx = decodeWire(request.params.transaction);
        const signed = await partiallySignTransaction([kora.keyPair], tx);
        return cosignResult(request.id, kora.address, getBase64EncodedWireTransaction(signed));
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
      getAuthToken: async () => "privy-token",
      sign: async wire => wire,
      fetchFn: async (_url, init) => {
        const { id, method } = JSON.parse(String(init?.body));
        methods.push(method);
        return Response.json({ jsonrpc: "2.0", id, result: { signer_address: kora.address } });
      },
    })).rejects.toThrow("The wallet did not sign the original v0 transaction");
    expect(methods).toEqual(["getPayerSigner"]);
  });

  it.each<KoraFailure>([
    { name: "HTTP error", error: "HTTP 503", respond: () => new Response(null, { status: 503 }) },
    { name: "unparseable response", error: "invalid response", respond: () => new Response("<html>") },
    {
      name: "wrong request ID", error: "invalid response",
      respond: ({ id }) => Response.json({ jsonrpc: "2.0", id: id + 1 }),
    },
    {
      name: "RPC error", error: "node refused sponsorship",
      respond: ({ id }) => Response.json({ jsonrpc: "2.0", id, error: { code: -32000, message: "node refused sponsorship" } }),
    },
    {
      name: "missing result", error: "no result",
      respond: ({ id }) => Response.json({ jsonrpc: "2.0", id }),
    },
    {
      name: "missing wire", error: "invalid co-sign result",
      respond: ({ id, kora }) => cosignResult(id, kora.address),
    },
    {
      name: "wrong fee payer", error: "invalid co-sign result",
      respond: ({ id, transaction, privy }) => cosignResult(id, privy.address, transaction),
    },
    {
      name: "malformed wire", error: "invalid signed transaction",
      respond: ({ id, kora }) => cosignResult(id, kora.address, "AAAA"),
    },
    {
      name: "changed memo", error: "changed the v0 transaction",
      respond: async ({ id, transaction, privy, kora }) => {
        const tx = decodeWire(transaction);
        const msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
        if (msg.version !== 0) throw new Error("Expected a v0 transaction.");
        const [ix] = msg.instructions;
        const messageBytes = getCompiledTransactionMessageEncoder().encode({ ...msg, instructions: [{ ...ix, data: Uint8Array.of(1) }] });
        const changed = await partiallySignTransaction([privy.keyPair, kora.keyPair], { ...tx, messageBytes: messageBytes as typeof tx.messageBytes });
        return cosignResult(id, kora.address, getBase64EncodedWireTransaction(changed));
      },
    },
    {
      name: "missing Privy signature", error: "did not preserve the verified wallet signature",
      respond: async ({ id, transaction, privy, kora }) => {
        const signed = await partiallySignTransaction([kora.keyPair], decodeWire(transaction));
        const signatures = { ...signed.signatures, [privy.address]: null };
        return cosignResult(id, kora.address, getBase64EncodedWireTransaction({ ...signed, signatures }));
      },
    },
    {
      name: "missing Kora signature", error: "did not provide a valid fee-payer signature",
      respond: ({ id, transaction, kora }) => cosignResult(id, kora.address, transaction),
    },
    {
      name: "invalid Kora signature", error: "did not provide a valid fee-payer signature",
      respond: ({ id, transaction, privy, kora }) => {
        const tx = decodeWire(transaction);
        const signatures = { ...tx.signatures, [kora.address]: tx.signatures[privy.address] };
        return cosignResult(id, kora.address, getBase64EncodedWireTransaction({ ...tx, signatures }));
      },
    },
  ])("rejects $name instead of reporting a pass", async ({ error, respond }) => {
    const [privy, kora] = await Promise.all([generateKeyPairSigner(), generateKeyPairSigner()]);
    await expect(checkKoraCosign({
      koraUrl,
      trader: privy.address,
      getBlockhash: async () => blockhash,
      getAuthToken: async () => "privy-token",
      sign: async wire => {
        const tx = getTransactionDecoder().decode(wire);
        return Uint8Array.from(getTransactionEncoder().encode(await partiallySignTransaction([privy.keyPair], tx)));
      },
      fetchFn: async (_url, init) => {
        const request = JSON.parse(String(init?.body));
        if (request.method === "getPayerSigner") {
          return Response.json({ jsonrpc: "2.0", id: request.id, result: { signer_address: kora.address } });
        }
        expect(request.method).toBe("signTransaction");
        return respond({ id: request.id, transaction: request.params.transaction, privy, kora });
      },
    })).rejects.toThrow(error);
  });
});
