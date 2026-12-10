# 11: Buy and sell a Game result, gated by region

**Source:** [the spec](../../memecoin-game-day/spec.md).

**Blocked by:** 08, 10

**Status:** resolved

**Assignee:** MrSufferer

**What to build:** real-money Game trading that can't widen access. Region tiers come from the host's edge geo header before render: **Nothing** (block page), **Games read-only** (union of Jupiter's API block, Jupiter's Terms list, Polymarket's blocked and close-only lists, plus Vietnam), **Full**. The Slate service is the only path to Jupiter orders: it refuses to build one below Full, for an OFAC SDN hit (screened silently at sign-in) or without the stored self-declaration. In Full, a Trader buys or sells Yes or No on a Game's three results in USDC on mainnet, re-quoted at build time with 2% slippage, simulated (and told the simulation covers only the deposit). Game positions are read from chain (Jupiter Position accounts by owner), marked at contracts × cached price, with `/positions` through the proxy on load and after each trade.

- [ ] Proxy tests: no order is built for read-only, Nothing, OFAC hit or missing declaration
- [ ] No buy on a cached price older than 30 s
- [ ] Read-only shows prices, score and held positions with "Games aren't available in your region" (or "…for this wallet")
- [ ] Demo Stream markets stay open in every tier but Nothing
- [ ] The Jupiter API key never reaches the browser
- [ ] The detail panel shows "Polymarket market via Jupiter (beta). Settled by Polymarket." and "Who settles this?" with the worst case in $
- [ ] Tiers are config beside the Slate allowlist

## Resolution

Merged to Flashstep `integration/solana-game-day` at 650fbdf.

**What it adds:**
- **Region tiers.** Tiers are config in `packages/slate-service/config/regions.json`, sourced from Polymarket's geoblock docs, Jupiter's Terms and Vietnam. The app reads the geo header in `app/page.tsx` before render, so Nothing gets the block page.
- **The Slate order proxy.** It refuses to build an order below Full, for an OFAC hit, without the declaration, or on a price older than 30 s. It returns 401 with no session and treats an unknown country as read-only. At build time it re-quotes and returns 409 if the price moved more than 2%. It enforces the $5 minimum and a $500 per-trade cap for email wallets, both as config, from spec user story 48.
- **Account service.** It flags OFAC wallets at every sign-in, from `config/ofac-sdn-solana.json` (rebuild it with `scripts/build-ofac.ts`). It also adds `GET /eligibility` and `COOKIE_DOMAIN`.
- **The app.** Buy, sell and sell-from-row now run build, simulate, sign and execute. Positions load on start and after each trade.
- **The detail panel.** It shows the Polymarket/Jupiter settlement text and "Who settles this?" with the worst case in $.

**Acceptance criteria:** all seven are done.

**Tests:** slate (41), account (34), game-day (208) and crank (99), with type checks and the build. A `curl` with `cf-ipcountry: KP` returns the block page.

**Partial:**
- Jupiter's `POST /orders` has no slippage parameter, so the 2% is enforced as the build-time re-quote, not on the order itself.
- There is no order-status polling after execute.
- Non-moneyline positions are ignored.
- The real Jupiter `/orders`, `/execute` and non-empty `/positions` responses were never verified; only fakes and the public docs were used.

**User steps:**
1. Run the Slate service with `JUPITER_API_KEY`, `ACCOUNT_URL` and `SLATE_ALLOWED_ORIGIN`.
2. Set `COOKIE_DOMAIN` on the account service when the services are on different subdomains.
3. Set `NEXT_PUBLIC_MAINNET_RPC` on the app.
4. Make one $5 Game buy and sell by hand on mainnet.
5. Refresh the region lists and the OFAC file before launch.
