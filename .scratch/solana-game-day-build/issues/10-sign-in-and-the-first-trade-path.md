# 10: Sign in and the first-trade path

**Source:** [the spec](../../memecoin-game-day/spec.md).

**Blocked by:** 04, 09

**Status:** resolved

**Assignee:** MrSufferer

**What to build:** one Sign in button asked only at the first trade, faucet or claim. **Continue with email** gives a Privy embedded wallet (email codes first; Google only in a real browser). **Use a wallet** lists installed Wallet Standard wallets and signs in with `solana:signIn`, falling back to a server-built `signMessage`. The server issues a 30-day rolling httpOnly session and merges local Follows into the account. The buy button turns into "Get $100 demo USDC" (Streams) or "Add USDC to trade Games" (Full tier), opening a Deposit sheet with address, QR, the Get USDC swap through Jupiter's swap API (no payer, no referral, keeps about 0.02 SOL) and a gasless top-up to about 0.02 SOL. A first trade is at most: sign in, one "Before your first trade" sheet, the ticket.

- [ ] Build check: the kit wallet plugin discovers Privy's wallet (via `registerWallet` if needed); otherwise Privy's SDK is the signer beside it, and the resolution says which
- [ ] Build check: Kora co-signs a v0 transaction signed by the Privy wallet
- [ ] Privy's confirm modal is hidden for email wallets, so the ticket is the only confirm; a $500 per-trade spend policy; Export key in the account menu
- [ ] The same email on a new device returns the same wallet and Follows; one wallet per Trader
- [ ] Each acknowledgement is stored once per wallet with timestamp and IP country
- [ ] A faucet failure shows "Demo funds unavailable, try again shortly"
- [ ] No card on-ramp; no Game funding prompt below the Full tier

## Resolution

Merged to Flashstep `integration/solana-game-day` at 1e2415c.

**What was added:**
- A new `packages/account-service`:
  - Sign-in with a wallet (Sign In With Solana) or with Privy.
  - A 30-day rolling httpOnly session.
  - Follows merged into the account.
  - Per-wallet acknowledgements, stored with a timestamp and IP country.
  - A Jupiter swap proxy that keeps the API key server-side and strips `payer` and referral params.
- In the game-day app:
  - Sign-in appears only at a buy, sell, faucet, claim, first trade or deposit.
  - Wallet sign-in uses `solana:signIn`, falling back to `signMessage`.
  - One "Before your first trade" sheet.
  - A Deposit sheet with address, QR, Get USDC and a gasless SOL top-up.
  - Export key is in the account menu.
  - The faucet failure line.
- Ticket 09's `fetchSuggested` now gets the wallet pubkey.

**Done:**
- Signing in with the same email on a new device returns the same wallet and Follows.
- Acknowledgements are stored per wallet.
- The faucet failure line.
- No card on-ramp, and no Game funding prompt below Full.

**Partial (needs a Privy app and a Kora node):**
- The Privy Wallet Standard discovery and Kora co-sign build checks weren't run. A dev page at `/dev/privy-check` runs both. A unit test only shows the Kora transaction shape.
- The $500 Privy spend policy is written (`scripts/apply-privy-policy.ts`) but not applied.
- Jupiter Game orders have no cap anywhere.

**Not wired:** buy and sell in the live app show "Trading isn't live in this build yet". Streams are still fixtures, and Games need ticket 11's order proxy. The faucet, deposit and swaps are unit-tested only.

**Tests:** `yarn account:test` (28), `game-day:test` (159), `slate:test` (25) and `crank:test` (59), plus type checks.

**User steps:**
1. Create a Privy app.
2. Run `yarn account:dev` and the frontend with the env vars listed in NOTES.md.
3. Apply the spend policy.
4. Start a Kora node and run both checks on `/dev/privy-check`.
5. Record the results here.
