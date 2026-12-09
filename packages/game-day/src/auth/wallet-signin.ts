/** Sign in with an installed Wallet Standard wallet: `solana:signIn` if it has it, else `signMessage` over text the server built. */

export type StdAccount = { address: string; publicKey: Uint8Array; chains?: readonly string[] };
export type StdWallet = {
  name: string;
  icon: string;
  chains: readonly string[];
  accounts: readonly StdAccount[];
  features: Record<string, any>;
};

export type Challenge = {
  message: string;
  fields: { domain: string; address: string; nonce: string; issuedAt: string; expiresAt: string };
};
export type AccountApi = {
  challenge(address: string): Promise<Challenge>;
  wallet(body: { address: string; message: string; signature: string }): Promise<{ wallet: string }>;
};

export function listSolanaWallets(all: readonly StdWallet[]): StdWallet[] {
  return all
    .filter(w => w.chains.some(c => c.startsWith("solana:")) && "standard:connect" in w.features && ("solana:signIn" in w.features || "solana:signMessage" in w.features))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
/** Wallets signal a declined prompt with EIP-1193 code 4001 or a "rejected"/"declined" message. */
const declined = (e: unknown) => (e as { code?: number })?.code === 4001 || /reject|declin|denied|cancel/i.test(String((e as Error)?.message));

export async function signInWithWallet(a: { wallet: StdWallet; api: AccountApi }): Promise<{ address: string; via: "wallet" }> {
  const { wallet, api } = a;
  const { accounts } = await wallet.features["standard:connect"].connect();
  const account: StdAccount | undefined = accounts[0] ?? wallet.accounts[0];
  if (!account) throw new Error("The wallet returned no account");
  const ch = await api.challenge(account.address);

  const signIn = wallet.features["solana:signIn"]?.signIn;
  if (signIn) {
    try {
      const f = ch.fields;
      const [out] = await signIn({ domain: f.domain, address: account.address, statement: "Sign in to Game day. This does not cost anything or send a transaction.", nonce: f.nonce, issuedAt: f.issuedAt, expirationTime: f.expiresAt });
      await api.wallet({ address: account.address, message: new TextDecoder().decode(out.signedMessage), signature: b64(out.signature) });
      return { address: account.address, via: "wallet" };
    } catch (e) {
      if (declined(e) || !wallet.features["solana:signMessage"]) throw e;
    }
  }
  const signMessage = wallet.features["solana:signMessage"]?.signMessage;
  if (!signMessage) throw new Error("This wallet can't sign a message");
  const [out] = await signMessage({ account, message: new TextEncoder().encode(ch.message) });
  await api.wallet({ address: account.address, message: ch.message, signature: b64(out.signature) });
  return { address: account.address, via: "wallet" };
}
