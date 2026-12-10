# Trader sign-in and onboarding

Label: wayfinder:grilling
Type: grilling
Status: resolved
Blocked by: 27
Assignee: MrSufferer

## Question

Given [Signing in without a wallet](27-signing-in-without-a-wallet.md), how does a new Trader get from a link to their first position? Cover the following:

- Which wallet options the screen offers (existing wallets, an embedded wallet, or both) and which one we recommend to a Stream viewer.
- When sign-in is asked for: on landing, on the first Follow, or on the first trade. What a visitor can do before it ([The Slate and discovery](20-the-slate-and-discovery.md) already gives a new Trader a first screen without a wallet).
- How the Sign-In With Solana message for the Follow store is asked for without a second prompt on every visit.
- How a new wallet gets funded: Demo USDC from the faucet for Streams, and USDC plus SOL for Games ([The money](09-the-money.md)), with the region tiers in [Legal posture and eligibility](22-legal-posture-and-eligibility.md).
- Where the first-trade self-declaration and the Predict disclosure sheet sit in this flow, so a first trade isn't three modals deep.

## Solana skills

solana-dev: kit/react.md, plus its Kora notes.

## Resolution

Resolved 2026-12-07 by grilling, from the findings of [Signing in without a wallet](27-signing-in-without-a-wallet.md).

- **Wallet options:** one **Sign in** button with two paths.
  - **Continue with email** creates a Privy embedded wallet. Email one-time codes come first because Google OAuth fails in the X and Telegram in-app browsers. Google is offered only in a real browser, and Telegram login waits for a later version.
  - **Use a wallet** lists any installed Wallet Standard wallet.
  - Email is what we recommend to a Stream viewer.
  - Privy was chosen because it is the only provider documented as a Wallet Standard wallet and with the user-signs, app-pays-fee shape Kora needs. It is free under 500 users and $299 a month at 1,000.
  - **Build checks, not tickets:** (1) `walletSigner` discovers Privy's wallet, through `registerWallet` if needed; (2) Kora co-signs a v0 signed by the Privy wallet. The fallback for either is Privy's own SDK as the signer beside `@solana/kit-plugin-wallet`.
- **When sign-in is asked:** only at the first action that needs a wallet: a trade, **Get demo USDC** or a claim.
  - Before that, a visitor can browse the Slate and Streams, open any market, see trade previews with prices, and Follow Teams and leagues (kept in local storage).
  - After a third Follow, one dismissible line appears: "Sign in to keep your Follows on every device". It blocks nothing.
- **Session:** one proof of identity, then a 30-day rolling httpOnly session cookie.
  - **Email wallets:** the server verifies Privy's access token, so there is no signature prompt.
  - **Installed wallets:** one Sign-In With Solana message during connect, using `solana:signIn`, which connects and signs in one popup where the wallet supports it. Other wallets get a `signMessage` popup right after connect, with the message built and verified by our server.
  - **Local Follows:** on the first sign-in they are unioned into the stored Follows.
  - **One wallet per Trader:** no linking of several wallets. The same email on a new device returns the same wallet, so Follows carry across devices.
- **Funding for Stream markets:** with no Demo USDC, the buy button becomes **"Get $100 demo USDC"**, or the faucet's own limit if that is lower.
  - One tap calls Predict's faucet with Kora paying the fee. The button then returns to Buy, keeping the amount.
  - No SOL is ever needed.
  - If the faucet fails, the Trader sees "Demo funds unavailable, try again shortly".
- **Funding for Games, Full tier only:** if the wallet lacks USDC or SOL, the Game buy button reads **"Add USDC to trade Games"** and opens a **Deposit** sheet. It shows:
  - the wallet address and a QR code;
  - "Send USDC on Solana; we'll turn about $3 of it into SOL for fees";
  - the **Get USDC** swap from SOL ([The money](09-the-money.md)).

  A wallet holding USDC but no SOL is offered a gasless Jupiter swap to about 0.02 SOL. Jupiter's sponsorship needs a swap of about $10 or more, so the suggested minimum deposit is $15.
  - No card on-ramp, as 09 decided, even though Privy offers one.
  - In the Games read-only tier no Game funding prompt ever shows.
- **First trade, at most three steps:**
  1. Sign-in, if not signed in.
  2. One **"Before your first trade"** sheet whose content depends on the market:
     - **Stream:** the Predict disclosure from [Legal posture and eligibility](22-legal-posture-and-eligibility.md), with "I understand".
     - **Game:** the self-declaration ("not in a restricted region, no VPN") as one checkbox, plus the "Settled by Polymarket" line.
     - **Missing funds:** the faucet or Deposit step sits inside this same sheet.
  3. The trade ticket's own confirm.

  Each acknowledgement is stored once per wallet on the server, with its timestamp and IP country. The OFAC screen runs silently at sign-in. A hit makes Games read-only, with "Games aren't available for this wallet".
- **Confirm for email wallets:** Privy's own confirmation modal is hidden, so the trade ticket, with its simulated outcome from [Simulating trades and MEV protection on Solana](23-simulating-trades-and-mev-protection-on-solana.md), is the only confirm.
  - Installed wallets keep their own popup.
  - **Export key** sits in the account menu.
  - A Privy spend policy caps each trade at $500.

Glossary: **Trader** sharpened (one Solana wallet, however they signed in; real money on Games, Demo USDC on Streams in phase 1).

Feeds [The Game-day screen](06-the-game-day-screen.md): the Sign in sheet, the faucet and Deposit states of the buy button, the "Before your first trade" sheet, the Follow nudge and the account menu. Also feeds [Sharing and growth](30-sharing-and-growth.md): what a signed-out visitor can do.
