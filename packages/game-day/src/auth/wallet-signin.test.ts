import { describe, expect, it, vi } from "vitest";
import { type AccountApi, listSolanaWallets, signInWithWallet, type StdWallet } from "./wallet-signin";

const ADDRESS = "Addr1";
const account = { address: ADDRESS, publicKey: new Uint8Array(32) };
const text = (s: string) => new TextEncoder().encode(s);

function wallet(features: Record<string, unknown>, over: Partial<StdWallet> = {}): StdWallet {
  return {
    name: "Phantom",
    icon: "data:",
    chains: ["solana:mainnet", "solana:devnet"],
    accounts: [],
    features: { "standard:connect": { connect: async () => ({ accounts: [account] }) }, ...features },
    ...over,
  } as StdWallet;
}

const api = (): AccountApi & { calls: unknown[] } => {
  const calls: unknown[] = [];
  const impl: AccountApi = {
    challenge: async (address: string) => ({ message: `msg for ${address}`, fields: { domain: "game.example", address, nonce: "n1", issuedAt: "t0", expiresAt: "t1" } }),
    wallet: async (body: { address: string; message: string; signature: string }) => {
      calls.push(body);
      return { wallet: body.address };
    },
  };
  return Object.assign(impl, { calls });
};

describe("listSolanaWallets", () => {
  it("lists wallets that connect on a Solana chain and can sign in or sign a message, by name", () => {
    const list = listSolanaWallets([
      wallet({ "solana:signMessage": {} }, { name: "Solflare" }),
      wallet({ "solana:signIn": {} }, { name: "Backpack" }),
      wallet({}, { name: "Only connects" }),
      wallet({ "solana:signMessage": {} }, { name: "Evm", chains: ["eip155:1"] }),
    ]);
    expect(list.map(w => w.name)).toEqual(["Backpack", "Solflare"]);
  });
});

describe("signInWithWallet", () => {
  it("uses solana:signIn when the wallet has it, sending the server's nonce, and posts the text the wallet signed", async () => {
    const signIn = vi.fn(async () => [{ account, signedMessage: text("signed text\nNonce: n1"), signature: Uint8Array.from([1, 2, 3]) }]);
    const a = api();
    const r = await signInWithWallet({ wallet: wallet({ "solana:signIn": { signIn } }), api: a });
    expect(signIn).toHaveBeenCalledWith(expect.objectContaining({ domain: "game.example", address: ADDRESS, nonce: "n1" }));
    expect(a.calls).toEqual([{ address: ADDRESS, message: "signed text\nNonce: n1", signature: "AQID" }]);
    expect(r.via).toBe("wallet");
  });
  it("falls back to signMessage over the server-built text", async () => {
    const signMessage = vi.fn(async () => [{ signedMessage: text("msg for Addr1"), signature: Uint8Array.from([9]) }]);
    const a = api();
    await signInWithWallet({ wallet: wallet({ "solana:signMessage": { signMessage } }), api: a });
    expect(signMessage).toHaveBeenCalledWith({ account, message: text("msg for Addr1") });
    expect(a.calls).toEqual([{ address: ADDRESS, message: "msg for Addr1", signature: "CQ==" }]);
  });
  it("falls back to signMessage when signIn throws because the wallet doesn't really support it", async () => {
    const signIn = vi.fn(async () => {
      throw new Error("unsupported");
    });
    const signMessage = vi.fn(async () => [{ signedMessage: text("msg for Addr1"), signature: Uint8Array.from([9]) }]);
    await signInWithWallet({ wallet: wallet({ "solana:signIn": { signIn }, "solana:signMessage": { signMessage } }), api: api() });
    expect(signMessage).toHaveBeenCalled();
  });
  it("does not fall back when the Trader rejects the prompt", async () => {
    const signIn = vi.fn(async () => {
      throw Object.assign(new Error("User rejected the request"), { code: 4001 });
    });
    const signMessage = vi.fn();
    await expect(signInWithWallet({ wallet: wallet({ "solana:signIn": { signIn }, "solana:signMessage": { signMessage } }), api: api() })).rejects.toThrow(/rejected/);
    expect(signMessage).not.toHaveBeenCalled();
  });
});
