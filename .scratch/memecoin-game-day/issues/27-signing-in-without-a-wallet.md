# Signing in without a wallet

Label: wayfinder:research
Type: research
Status: resolved
Blocked by: none
Assignee: MrSufferer

## Question

What are the options on Solana for a Stream viewer with no wallet to start trading on the Game-day screen, and what does each one support? Find facts, don't decide. Cover the following:

- **Embedded and social-login wallets** live today on Solana (for example Privy, Dynamic, Turnkey, Web3Auth, Phantom's embedded or Connect offering, Para): who holds the key, export and recovery, pricing at 1k and 10k monthly users, and whether they work in an embedded browser (X, Telegram, Pump.fun's in-app views).
- **What each can sign:** `signMessage` for the Sign-In With Solana message the Follow store needs ([The Slate and discovery](20-the-slate-and-discovery.md)); v0 transactions with a fee payer that isn't the user (Kora sponsorship for Stream trades, [The money](09-the-money.md)); Jupiter's unsigned order transactions, where the Trader pays SOL.
- **Fit with our wallet stack:** whether each plugs into `@solana/kit-plugin-wallet` + `@solana/react` (Wallet Standard), or needs its own SDK beside it ([Simulating trades and MEV protection on Solana](23-simulating-trades-and-mev-protection-on-solana.md)).
- **Funding a new wallet:** card or Apple Pay onramps to USDC or SOL on Solana that these providers bundle, and their region lists against the tiers in [Legal posture and eligibility](22-legal-posture-and-eligibility.md).
- **Phase 1 demo:** whether a demo needs any real-money onramp at all, given Stream markets use Demo USDC from a faucet.

Findings go in `research/27-signing-in-without-a-wallet.md`.

## Solana skills

solana-dev: kit/react.md (Wallet Standard and `@solana/react`), and its Kora notes for sponsored fees.

## Resolution

Resolved 2026-12-07 by research. Five embedded-wallet providers are live with Solana (Privy, Dynamic, Turnkey, Web3Auth, Para); Phantom Connect is free but its Portal has taken no new apps since 2026-09-28, so its social login is closed to us. All five hold keys non-custodially in shares or enclaves and offer `signMessage` and v0 signing. Only Privy documents a user-signed v0 with an app fee payer, which is the Kora shape, and only Privy (and perhaps Web3Auth) is a Wallet Standard wallet that `@solana/kit-plugin-wallet` might discover as is; the others need a signer wrapper beside our stack. Google login fails in embedded webviews, so email or SMS codes are the safe path inside X and Telegram. Prices at 1k and 10k users run from free (Web3Auth, Para at 1k) to about $2,000 (Privy at 10k), and Turnkey bills by signature. Stream demo trades need no onramp (Demo USDC faucet, Kora pays devnet fees); Games need real USDC and a little SOL. Details and the Unverified list: [research/27](../research/27-signing-in-without-a-wallet.md).
