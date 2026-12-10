# The Game-day screen

Label: wayfinder:prototype
Type: prototype
Status: resolved
Blocked by: 17, 20
Assignee: MrSufferer

## Question

What does one live screen with all of a Trader's open positions look like, and how does it behave? It should show:

- the Trader's followed Games from the Slate, each with its live score and the Trader's positions in it;
- live Streams, each a coin with one or more AMM-priced Stream markets, countdowns and the chance in cents;
- an **Exposure** summary across everything: value if sold now, most they can win, most they can lose;
- a discovery rail suggesting markets related to what they follow and hold.

It also needs to answer these:

- What is a tile, and what ticks?
- What happens when a market settles?
- How does a Trader drill into one market or jump to its Stream?
- How does a Trader buy or sell from the screen, including the simulated trade preview?
- Where does a Liquidity provider's LP vault position show?
- How does the read-only **"what if"** view work: the Trader picks a result for one or more held Games and sees Exposure change across every position ([Game-day combos](24-game-day-combos.md), which it replaces)?

Stream markets in the demo are Predict markets on devnet, read and traded through `@pm-amm/sdk` (or a Codama client generated from Predict's IDL) with mock USDC. Their tiles say they are settled by our crank from the Readings ([Use Predict or build our own pm-AMM](25-use-predict-or-build-our-own-pm-amm.md)). The LP vault doesn't exist in phase 1. Where a Liquidity provider's position appears, it is a per-market Predict LP position.

A Stream market tile has these states, from [How Stream markets trade on the pm-AMM](17-how-stream-markets-trade-on-the-pm-amm.md): "Opens in …" before the start Reading, trading during the Window, closed during the end lookback, then settled as YES, NO or Split ("topped up by our crank" in phase 1). The trade ticket has a slippage tolerance that defaults to 2%.

Staleness follows [How the screen stays live](28-how-the-screen-stays-live.md): a price past twice its target greys with "as of 0:14", one thin banner per source that is down, no Game buy on a cached price older than 30 s, and "Your wallet doesn't support the demo network" for wallets that can't sign devnet.

Sign-in and onboarding follow [Trader sign-in and onboarding](29-trader-sign-in-and-onboarding.md): the Sign in sheet (email or installed wallet), the buy button's "Get $100 demo USDC" and "Add USDC to trade Games" states with the Deposit sheet, the one "Before your first trade" sheet, the soft Follow nudge after three Follows and the account menu with Export key.

Sharing follows [Sharing and growth](30-sharing-and-growth.md): a Share sheet on markets and positions, and links that open the screen with one market's detail open and the shared card on top.

Take the Slate ordering, the row/tile split and the discovery rail from [The Slate and discovery](20-the-slate-and-discovery.md), and the region tiers, Demo badge, settlement labels and popovers, first-trade sheets and About settlement page from [Legal posture and eligibility](22-legal-posture-and-eligibility.md), as given.

Use the Kalshi-style design in `packages/nextjs/app/prototype/market`, and take the Game states and labels from [How the Game works](07-how-the-game-works.md) as given.

## Solana skills

solana-dev: frontend.md and kit/react.md (wallet connect and live balances in the prototype, mocked if the program doesn't exist yet), plus the findings of [Simulating trades and MEV protection on Solana](23-simulating-trades-and-mev-protection-on-solana.md). Also use the number-formatting skill for prices, amounts and cents.

## Resolution

Resolved 2026-12-07 by prototype review with the user. Asset: `packages/nextjs/app/prototype/game-day-screen/` (throwaway, in-memory, wallet mocked; open `/prototype/game-day-screen`, scenes by `?scene=live|new|stale|crank-late|readonly|blocked|no-devnet`, tabs by `?tab=positions|games|streams`). Three layouts were built (a status-ordered feed, a two-pane desk, a timeline) and the user chose the **timeline**, then asked for it to be cut to the core trader workflows and for a real Stream screen. A fresh review pass and a look at Kalshi's public help pages shaped the cuts (Kalshi findings: quick sell per row, cash and portfolio value in the header, minimal sports cards, settlement as a state change, alerts as settings). The old `prototype/game-day` route is left as it was.

- **Three tabs: Positions, Games, Streams.** The header on every tab shows value and profit/loss in Games (USDC) and in Streams (Demo USDC, never summed) and the cash balances. No separate nav bar, no controls on screen.
- **Positions (the default):**
  - **Ready to claim** on top, one filled Claim button per settled Game or Stream position.
  - **Your positions, next to settle first**: one row per position, with what it is, a one-line status ("Live 61'", "Closes in 93s", "Full time, waiting for Polymarket"), value and profit/loss, and Sell where selling is possible. One time format for every countdown. A dot marks the state: green claimable, amber under two minutes, grey otherwise.
  - **Find a market**: the discovery picks in the order from [The Slate and discovery](20-the-slate-and-discovery.md), plus live Streams not held, with links to the other two tabs.
  - Behind four plain links: **What if**, **Win and loss limits** (the Exposure card: if sold now, most to win, most to lose, per currency), **Liquidity** (per-market Predict positions, outside the totals), **How things settle** (About settlement and the Known risks).
- **Tapping a row opens the market's detail panel**, where buying and selling happen with the simulated preview, 2% slippage default, and the refuse-to-sign case. The ticket's button runs the whole first-trade path in place: Sign in, then "Get $100 demo USDC" or "Add USDC to trade Games", then the one "Before your first trade" sheet, then Buy. Settlement label and "Who settles this?" live in the detail panel, not on every row. Share, Follow and the Demo badge live there too; rows carry only a small "Demo" tag on Stream positions.
- **Games tab:** league chips, then Live now, Later today and Finished. Each Game is a card with the score, three tappable prices and a Follow link; prices grey past 10 s, no Game buy past 30 s.
- **Streams tab:** a row of live coins (a dot on coins held), a player box (Pump.fun links out), the streamer, the Streamer-holds disclosure, and one card per market: large chance %, chart, countdown or settled result (YES, NO, Split), big Yes and No buttons with cents, and the held position with Sell or Claim.
- **Settlement states** are as given in [How the Game works](07-how-the-game-works.md) and [How Stream markets trade on the pm-AMM](17-how-stream-markets-trade-on-the-pm-amm.md); a Split pays 50¢ a share on the screen and on Claim alike.
- **Banners:** one plain line per condition ("Game prices delayed", "Crank delayed", Games read-only), and the block page for the Nothing tier. A wallet that can't sign devnet gets the message in the Stream ticket.
- **What was cut and why:** the feed and desk layouts, the league row on Positions, per-row Follow, Share and settlement popovers, and the eight-number Exposure header. Too many buttons and too much detail for one person to watch. Price alerts and settlement notifications, as Kalshi has them, are settings and not part of the screen: recorded here for the spec, not built.
- **Left unproven:** the prototype was looked at at about 500 px wide and on desktop only through screenshots; the sign-in, deposit, share and deep-link sheets were built but not clicked through by the user. Real wallet, Jupiter and Predict behaviour are not tested.

Glossary needs nothing new: Trader, Slate, Follow, Game, Stream, Stream market, Exposure and Game-day screen cover every label used.
