import { describe, expect, it, vi } from "vitest";
import { createIdentityTokens } from "./identity-token";

const who = { userId: "did:privy:é1", address: "Trader111" };
const NOW = 1_000_000;
const token = ({ sub = who.userId, exp = NOW + 3600, wallets = [who.address] } = {}) => {
  const linked = JSON.stringify(wallets.map(address => ({ type: "wallet", address })));
  return `h.${Buffer.from(JSON.stringify({ sub, exp, linked_accounts: linked })).toString("base64url")}.s`;
};

describe("the Privy identity token sent to the fee sponsor", () => {
  it("uses the token Privy already holds without a request", async () => {
    const fetchToken = vi.fn();
    const held = token();
    expect(await createIdentityTokens(fetchToken, () => NOW)(who, held)).toBe(held);
    expect(fetchToken).not.toHaveBeenCalled();
  });

  it("asks Privy once for many trades, even at the same moment", async () => {
    const fetchToken = vi.fn(async () => token());
    const get = createIdentityTokens(fetchToken, () => NOW);
    await Promise.all([get(who, null), get(who, null)]);
    await get(who, null);
    expect(fetchToken).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["about to expire", token({ exp: NOW + 30 })],
    ["another user's", token({ sub: "did:privy:2" })],
    ["issued before the wallet was linked", token({ wallets: [] })],
    ["unreadable", "nonsense"],
  ])("replaces a held token that is %s", async (_why, held) => {
    const fresh = token();
    expect(await createIdentityTokens(async () => fresh, () => NOW)(who, held)).toBe(fresh);
  });

  it("does not keep a failed request", async () => {
    const fresh = token();
    const fetchToken = vi.fn().mockRejectedValueOnce(new Error("Too many requests")).mockResolvedValueOnce(fresh);
    const get = createIdentityTokens(fetchToken, () => NOW);
    await expect(get(who, null)).rejects.toThrow("Too many requests");
    expect(await get(who, null)).toBe(fresh);
  });
});
