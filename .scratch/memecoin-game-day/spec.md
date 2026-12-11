# Game-day screen on Solana

Label: ready-for-agent
Status: ready to build. Phase 1 (the grant demo) is the build target. Phase 2 is specified so the phase 1 build doesn't close it off, and it is gated on the real-money conditions under Further Notes.

Source: the 30 tickets of the map [Solana game day](map.md), written 2026-12-08. This replaces the story of the Flashstep spec ([mangekyou-labs/flashstep#1](https://github.com/mangekyou-labs/flashstep/issues/1)) and keeps its frontend and design. Terms are from the **Solana game day** section of the glossary. The build lives in the Flashstep repo: a new Anchor workspace plus a new `@solana/kit` frontend package that carries over this repo's prototype UI.

The startup request, which fixes the scope: *"Game-day mode for prediction markets: build a live game-day experience around the positions a fan already holds. Show open positions across games in one readable live view; connect market discovery to the games and positions a fan follows; keep position status, outcomes and exposure easy to understand. Integrate an existing market's trading and resolution APIs first, with RPC subscriptions, @solana/react-hooks, simulated trades and MEV protection. Keep live sports data, licensing, user eligibility and jurisdictional requirements explicit."*

## Problem Statement

A Trader holds prediction-market positions across several football matches on a busy day, and sometimes on a memecoin a Streamer is broadcasting. Today those positions sit in different apps and tabs. Nothing shows in one place what each one is worth now, which settles next, what is ready to claim, or the most the Trader can win or lose across all of them. Finding the next market means leaving the matches they care about. The view doesn't know which Teams they follow or what they already hold.

On Solana the closest product, Pumpcade, puts markets where attention already is and settles them in minutes. But a backend signs one spot price read at the close, the money is a contest token its issuer can freeze, and it runs only on devnet. Polymarket's football markets are reachable from a Solana wallet through Jupiter's Prediction API, but only one market at a time, with no view of the whole game day.

The Trader also can't see plainly who settles each position, whether they may trade it where they are, or whether the price on the screen is live.

## Solution

The **Game-day screen**: one live screen with every open position a Trader holds across the day's Games and Streams, and their Exposure.

- **Games** are football matches on the day's **Slate**, traded, sold and claimed in-screen in USDC through Jupiter's Prediction API over Polymarket, and settled by Polymarket. The Trader **Follows** Teams and leagues, and the screen shows their Games and every Game they hold.
- **Stream markets** are our own markets on a Streamer's memecoin, opened from two Templates (**Up or down** and **Above a market cap**). They are priced by a dynamic pm-AMM and settled from **Readings**: the median of **Samples** read from the coin's own pool.
  - **Phase 1 (grant demo):** Stream markets run on Predict (an MIT pm-AMM) on devnet, in Demo USDC. Our **Crank** opens each market, seeds it, and reports its result from a Readings program on mainnet. Every report can be checked in the browser.
  - **Phase 2:** a fork of Predict settles from Readings inside the program, so nobody reports the result. It is backed by an **LP vault** of Liquidity providers' USDC, enforces the **Liquidity cap**, and is audited before it takes real money.
- The screen has three tabs (Positions, Games, Streams) under a header showing value, profit/loss and cash, with USDC and Demo USDC shown apart and never added together. Every trade is simulated before signing. Stream trades carry a `min_output` bound and go through a trusted RPC. Every position says who settles it.
- Eligibility is explicit. There are three region tiers. A server proxy never widens access. Wallets are screened against OFAC. A one-time self-declaration comes before the first Game trade. Team names are plain text with no crests. A Known risks list is published.

Why a Trader picks this over Pumpcade, in order: nobody decides a Stream result (phase 2; checkable in phase 1); the money is real and stays the Trader's; every Game and Stream position sits on one screen with its Exposure; and it runs live on mainnet. A Game alone is no better than holding it on Jupiter directly. The edge is having it on the same screen as everything else.

## User Stories

### Trader: arriving and browsing (signed out)

1. As a Trader, I want to open the screen without signing in, so that I can see what's on today before committing to anything.
2. As a new Trader, I want my first screen to show the Slate's top Games by volume (live ones first) and every live Stream, so that I see the busiest markets at once.
3. As a new Trader, I want a one-tap row of the allowlisted leagues and a Team search, so that I can make the screen mine in one move.
4. As a Trader, I want my first Follow to reshape the screen at once, so that I can see the Follow worked.
5. As a signed-out Trader, I want to open any market and see a trade preview with prices, so that I can judge it before I sign in.
6. As a signed-out Trader, I want my Follows kept on this device, so that I don't lose them before I make an account.
7. As a Trader with three Follows, I want one dismissible line offering to keep them on every device, so that I'm nudged to sign in without being blocked.

### Trader: Following and the Slate

8. As a Trader, I want to Follow a Team once and see its Games in every competition (league, cup, Champions League), so that I don't have to Follow it again per competition.
9. As a Trader, I want to Follow a league, so that all of its Slate Games show on my screen.
10. As a Trader, I want the Slate limited to major leagues and to Games with real trading (about $10k of result-market volume), so that every price I see is a fair one.
11. As a Trader, I want the game day to run 06:00 to 06:00 UTC, with a live Game staying until full time and a held Game staying until I claim it, so that nothing I hold disappears at midnight.
12. As a Trader with ten or more Games, I want them ordered by status (held and live, followed and live, upcoming by kickoff, claimable pinned, finished collapsed), so that what needs me is on top.
13. As a Trader, I want held Games as full tiles and followed-but-unheld Games as one-line rows that expand on tap, so that the screen stays readable.
14. As a Trader, I want a league chip filter on the Games tab, so that I can narrow a crowded day.
15. As a Trader, I want to search for Teams that are in the registry, so that I can Follow clubs whose name I only half remember.

### Trader: discovery

16. As a Trader, I want at most five suggestions in a fixed order (a live Stream on a coin I've traded, today's Games of my Follows not yet held, a followed Team's next match, Jupiter's suggestions filtered to the Slate, then the top Games), so that discovery follows what I follow and hold.
17. As a Trader, I want suggestions never to repeat something I hold or show the same Game twice, so that the rail isn't wasted.
18. As a Trader on a settled market's page, I want live suggestions underneath, so that a finished market leads somewhere.

### Trader: Games

19. As a Trader, I want each Game to show the live score, period and minute, so that I can follow the match from the screen.
20. As a Trader, I want "Score via Jupiter from Polymarket, may be delayed" under the score, so that I know how far to trust it.
21. As a Trader, I want three tappable prices in cents (home, draw, away), so that I can buy any result in one tap.
22. As a Trader, I want to buy Yes or No on any of the three results with USDC, so that I can back or fade a result.
23. As a Trader, I want to sell a Game position before full time, so that I can take profit or cut a loss.
24. As a Trader, I want every football position my wallet holds through Jupiter to show on its Game (totals, spreads, exact score and so on), so that my Exposure is complete even for markets this screen doesn't sell.
25. As a Trader, I want to sell and claim those other positions in-screen, so that I never have to leave the screen to manage them.
26. As a Trader, I want a Game's state to move Live → Full time, waiting for Polymarket → Claimable, so that I know why I can't claim yet.
27. As a Trader, I want a Game price to grey out with "as of 0:14" once it's stale, so that I don't trade on an old number without knowing.
28. As a Trader, I want buying blocked on a cached price older than 30 seconds, and every ticket re-quoted at build time, so that I never fill far from what I saw.
29. As a Trader, I want a winning Game position I forget to claim to be auto-claimed by Jupiter within 24 hours, so that I never lose a win by not signing.

### Trader: Stream markets

30. As a Trader, I want a row of live coins on the Streams tab, with a dot on the coins I hold, so that I can jump to my Streams.
31. As a Trader, I want each Stream's player embedded for YouTube, Twitch and Kick, and a thumbnail with "Watch on Pump.fun" for Pump.fun, so that I can watch while I trade.
32. As a Trader, I want one card per market with a large chance in cents, a chart, a countdown or the settled result, and big Yes and No buttons, so that a fast market is quick to read and trade.
33. As a Trader, I want Up or down markets to open at 50¢ once the start Reading is fixed, and to show "Opens in …" before that, so that nobody trades before the starting price is known.
34. As a Trader, I want Above a market cap markets to open at a price set from the coin's recent volatility, never outside 10¢–90¢, so that the opening price is sensible.
35. As a Trader, I want trading to stop at the Cutoff, when the end Reading's lookback begins, so that nobody trades while the result is being read.
36. As a Trader, I want to see "Streamer holds X% of supply · creator holds Y%", with a badge at 5% or more marked "known wallets only", so that I know whether a big holder is running the Stream.
37. As a Trader, I want to see what position the Streamer's wallet holds in the market, so that I know whether they're trading against me.
38. As a Trader, I want live Sample progress during a lookback ("Samples 41 / ≥20 · slices 5/6"), so that I can watch the Reading being taken.
39. As a Trader, I want a Tie, too few Samples, or an unsettled market to end in a Split paying 50¢ a share, so that no side is called when it can't be.
40. As a Trader in phase 1, I want every Stream market and position tagged Demo, so that I never confuse Demo USDC with money.
41. As a Trader, I want a Template shown as "Not enough liquidity", or not shown at all, when the coin is too thin for a fair price, so that I only see markets that can't be cheaply rigged.

### Trader: trading safely

42. As a Trader, I want every trade simulated as the exact transaction I'll sign, with the result shown before I confirm, so that I know what I'll get.
43. As a Trader, I want the screen to refuse to sign when the simulation fails, so that I never sign a transaction that will fail or misbehave.
44. As a Trader, I want a 2% slippage default that I can change, enforced on Stream trades as a minimum output, so that a sandwich can't take more than I allowed.
45. As a Trader, I want my Game ticket to say the simulation only previews my deposit and that the fill happens on Polymarket, so that I know what was and wasn't checked.
46. As a Trader with an email wallet, I want the trade ticket to be the only confirm, so that I don't click through two dialogs.
47. As a Trader with an installed wallet, I want my wallet's own popup kept, so that I sign the way I'm used to.
48. As a Trader, I want each trade capped at $500 on an email wallet, so that a slip or a stolen session can't drain me.

### Trader: Positions and Exposure

49. As a Trader, I want Positions to be the default tab, so that the first thing I see is what I hold.
50. As a Trader, I want "Ready to claim" on top, with one Claim button per settled position, so that I collect wins first.
51. As a Trader, I want one row per position, next to settle first, with what it is, a one-line status, value, profit/loss and Sell, so that I can manage everything from one list.
52. As a Trader, I want one time format for every countdown and a dot for state (green claimable, amber under two minutes, grey otherwise), so that I can scan the list.
53. As a Trader, I want the header to show value, profit/loss and cash for Games (USDC) and Streams (Demo USDC) separately, so that demo money never inflates my real totals.
54. As a Trader, I want a Win and loss limits view (if sold now, most to win, most to lose, per currency), so that I know my worst and best case.
55. As a Trader, I want a read-only What if view where I pick results for my held Games and see how Exposure changes, so that I can see how my positions relate without anyone pricing a combo.
56. As a Trader, I want to tap a row to open the market's detail panel, where buying, selling, the settlement label, Share and Follow live, so that the rows stay simple.
57. As a Trader, I want a How things settle page (About settlement and the Known risks), so that the fine print is one link away.
58. As a Trader, I want price alerts and settlement notifications as settings, so that the screen doesn't have to be open to know something happened. (Specified, not in the demo build.)

### Trader: settlement and trust

59. As a Trader, I want "Who settles this?" on every position: "Polymarket market via Jupiter (beta). Settled by Polymarket." or "Demo. Settled by our crank from Readings.", so that I know whom I'm trusting.
60. As a Trader, I want each settlement explanation to give the market's worst case in dollars, matching Exposure, so that risk is stated in one consistent number.
61. As a Trader in phase 1, I want a Stream market's detail to show the reporting key, links to both mainnet Reading accounts, the Sample count, the median and the rule, so that I can see how the result was reached.
62. As a Trader, I want a Check button that rereads the Samples in my browser and shows ✓ or "Report disagrees with Readings", so that I don't have to trust the Crank's report.
63. As a Trader, I want a Split in phase 1 to show "Split (topped up by our crank)" and the top-up snapshot, so that I can check I got my 50¢.
64. As a Trader, I want a "Crank delayed" banner, and Late on a market not resolved within 10 minutes, so that I know when the Crank is behind.
65. As a Trader, I want to be told that an unresolved phase 1 market leaves only pair redemption (1 YES + 1 NO → $1), so that I know the risk before I trade.
66. As a Trader in phase 2, I want anyone to be able to settle a market or call a Split after 24 hours, so that the Crank can delay a market but never decide it.

### Trader: sign-in and funding

67. As a Trader, I want sign-in asked only at my first trade, demo faucet or claim, so that browsing is free.
68. As a Trader, I want "Continue with email" to give me a wallet without installing anything, and to work inside X's and Telegram's in-app browsers, so that I can trade from a link in chat.
69. As a Trader, I want "Use a wallet" to list my installed wallets and sign me in with one Sign-In With Solana popup, so that connecting and proving who I am take one step.
70. As a Trader, I want a 30-day rolling session, so that I'm not asked again every visit.
71. As a Trader, I want the same email on a new device to return the same wallet and my Follows, so that I'm one Trader everywhere.
72. As a Trader, I want my local Follows merged into my account at first sign-in, so that nothing I did signed out is lost.
73. As a Trader with insufficient Demo USDC, I want the buy button to become "Get demo USDC" and then go back to Buy with my amount kept when the faucet grant covers it, so that I can try a Stream market with no SOL.
74. As a Trader without USDC or SOL for Games, I want the buy button to read "Add USDC to trade Games" and open a Deposit sheet (address, QR code, "we'll turn about $3 into SOL for fees", a SOL-to-USDC swap), so that funding happens without leaving the screen.
75. As a Trader with USDC but no SOL, I want a gasless swap to about 0.02 SOL, so that I can pay Game fees without buying SOL elsewhere.
76. As a Trader, I want my first trade to take at most three steps (sign in, one "Before your first trade" sheet, the ticket), so that onboarding doesn't kill the moment.
77. As a Trader, I want an Export key option in the account menu, so that the email wallet is really mine.
78. As a Trader, I want a wallet that can't sign on the demo network to be told "Your wallet doesn't support the demo network" and pointed to the email wallet, so that I'm not stuck.

### Trader: eligibility

79. As a Trader in a Games read-only region, I want to still see Game prices, scores and any position I hold, with "Games aren't available in your region" in place of Buy, so that the screen works and is honest about why.
80. As a Trader in a Games read-only region, I want Demo Stream markets fully usable, so that I can still try the whole Stream loop.
81. As a Trader whose wallet is on the OFAC list, I want Games to go read-only with "Games aren't available for this wallet", so that the rule is stated, not hidden.
82. As a Trader, I want a one-time self-declaration before my first Game trade (not in a restricted region, no VPN) and a one-time Predict disclosure before my first Stream trade, so that I know the terms before I trade.
83. As a visitor from a sanctioned place, I see a block page and no screen.

### Trader: sharing

84. As a Trader, I want to share a market, a position or (after the game day) a recap as a link with a rendered preview card, so that friends see it in X or Telegram.
85. As a Trader, I want shared positions to show percentages by default, with dollars only if I switch them on, and never my address, so that sharing doesn't expose me.
86. As a visitor opening a shared link, I want the screen with that market's detail open and the shared card on top (never the sharer's live position), so that I land on the thing I was sent.
87. As a visitor opening `/t/<team>` or `/l/<league>`, I want it Followed locally with an Undo toast and today's or the next Game shown, so that a Team link puts its Games on my screen.
88. As a Trader, I want share cards to use cents, "Settled by Polymarket" or "Demo", plain team names and no "bet" or "odds" wording, so that a card never misstates what it is.

### Streamer

89. As a Streamer, I want to link my Stream to my coin by putting a one-time code in my stream title, so that nobody can open markets in my name.
90. As a Streamer on Pump.fun whose wallet created the coin, I want my Stream verified at once by matching the stream's creator address, so that I skip the code.
91. As a Streamer in phase 1, I want to sign into the Streamer console with my wallet and ask for Up or down or a mirrored Above a market cap pair, so that I choose when markets open without needing SOL or an onchain role.
92. As a Streamer, I want Above a market cap always to open as a mirrored pair (−20% with +20%, −50% with 2×), so that Traders can see I picked the moment, not the side.
93. As a Streamer, I want at most one Up or down and one pair open per Stream, so that my Stream isn't flooded with markets.
94. As a Streamer, I want a browser-source overlay URL showing live prices, a short link with a QR code, and the result when a market settles, so that viewers can trade from my broadcast.
95. As a Streamer, I want "Copy for chat" to give one line such as "Will $COIN be up in 15 min? 52¢ → link", so that I can post a market in chat in one paste.
96. As a Streamer, I want to see "Traders you brought" and their volume, so that I know what my Stream drives. (Specified, built after the demo.)
97. As a Streamer in phase 2, I want to sign `open_market` myself with no SOL, so that opening a market is mine and not the Crank's.
98. As a Streamer in phase 2, I want 10% of each fee on markets I opened, paid at settle, so that I'm paid for the trading my Stream brings.

### Liquidity provider (phase 2)

99. As a Liquidity provider, I want to deposit USDC into one shared LP vault for SPL shares, so that I earn fees across every Stream market.
100. As a Liquidity provider, I want deposits and withdrawals queued to the end of the game day and executed at a plain-USDC NAV, so that nobody can game the share price.
101. As a Liquidity provider, I want each market seeded at no more than the Liquidity cap, 2% of NAV, and the coin's remaining headroom, so that one market or one coin can't sink the vault.
102. As a Liquidity provider, I want 80% of every fee into the vault, so that trading pays for the AMM's expected loss.
103. As a Liquidity provider, I want a Liquidity card (shares, last-epoch value, estimated value now, fees today, amount at risk, queued actions) kept apart from Trader Exposure, so that my vault stake isn't mixed with my trades.
104. As a Liquidity provider, I want deposits limited to an allowlist (the treasury first) until the legal gate clears, so that the vault doesn't take outside money before it may.

### Anyone

105. As anyone, I want to be able to call settle, Split after 24 hours, `harvest` and `roll_epoch` in phase 2, so that no single key is needed to finish a market or a game day.
106. As anyone, I want an About settlement page and a public status page naming the program ids, upgrade authorities, Crank keys and every allowlist change, so that I can audit who holds power.

### Operator (us)

107. As the operator, I want the Crank on two hosts with different RPC providers, both sampling, and a standby taking over market-keeper jobs when the leader's heartbeat stops, so that one host failing doesn't leave markets unresolved.
108. As the operator, I want Telegram alerts on an empty 5-second slice, a heartbeat older than 15 seconds, or a resolve not sent within 2 minutes, so that I hear about a failing Crank before Traders do.
109. As the operator, I want a new resolver key each game day held in Solana Keychain, so that a lost key strands at most one day's markets.
110. As the operator, I want the Slate allowlist, Team registry and region tiers as config, so that changing them doesn't need a code change.
111. As the operator, I want the Slate service to call Jupiter in proportion to trades rather than to watchers, so that the rate limit holds as Traders grow.

## Implementation Decisions

### Phases

- **Phase 1 (grant demo):** Games on mainnet with real USDC. Stream markets on Predict (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`) on devnet in Predict's mock USDC, shown as Demo USDC. Our Crank creates every Predict market, so its resolver key is `market.authority` and reports each result. There is no LP vault, so no Liquidity provider money is at stake. Predict's mainnet "trust-based POC" is never used.
- **Phase 2:** a fork of Predict's MIT code adds an explicit open time and Cutoff, settlement from Readings in-program, a Split outcome, a per-market fee (5% default), the enforced Liquidity cap, the LP vault and Streamer-signed `open_market`. It drops Predict's global DAO fee account, which makes every swap serialize. No pm-AMM is written from scratch. The fork is audited before real money.

### Modules

Deployables are the **Readings program** (mainnet in both phases), the **Crank service**, the **Slate service**, the **frontend**, and in phase 2 the **forked pm-AMM program** with the LP vault. Shared pure code sits in a **math crate** (Reading median, coverage rule, market cap, Liquidity cap, seed price) and a **screen model** in the frontend.

#### Readings program (Anchor 1.2.2)

- One Reading account per (market, pinned time). Samples are written only by keys on the `GlobalConfig` crank allowlist, at most one per slot per Reading. Each Sample stores its slot and timestamp. A duplicate in the same slot is dropped.
- A Sample reads the coin's own venue at that slot: the Pump.fun bonding curve while it isn't `complete`, then only the canonical PumpSwap pool derived from the mint. Side pools never count. Slots in the graduation gap record nothing. Mayhem coins and coins on older buy paths get no Stream markets.
- A Reading is the median of Samples in `[T − 30s, T]`, pinned to `Clock.unix_timestamp`. It is **thin** if it has fewer than about 20 Samples or any 5-second slice is empty. Readings are write-once.
- Readings are in SOL. USD Templates use a Pyth SOL/USD price the Crank posts at the same pinned time. Market cap = Reading × the mint's supply, read per mint. A coin whose mint authority isn't revoked gets no Above a market cap.
- The Squads 2-of-3 holds the crank allowlist and the upgrade authority. Every allowlist change emits an event. A closed Reading account refunds its rent and can't be reopened with different Samples.

#### Templates and Stream market rules

- **Up or down:** "$COIN higher in N minutes?", with Windows of 5 and 15 minutes. It opens at 50¢ when the start Reading's lookback closes and trades until the Cutoff.
- **Above a market cap:** "$COIN above $X market cap at HH:MM?", at most 2 hours out. The opening Reading fixes the threshold (from the menu −50%, −20%, +20%, +50%, 2×, rounded) and the Liquidity cap. The seed price is Φ(ln(cap_now / threshold) / (σ√time_left)), with σ the 1-hour realised volatility of the coin's own pool. A menu entry whose seed falls outside 10¢–90¢ isn't offered. It is always opened as a mirrored pair (−20%/+20%, −50%/2×). If either side can't be offered, neither is.
- **Cutoff** = the start of the end Reading's lookback. Nobody can move it.
- **Liquidity cap:** seed V₀ ≤ 1.2% × Q × d. Q is the venue's quote reserve and d is 5% for Up or down or the threshold distance, both taken from a Reading at open and converted to USDC with the posted Pyth price. The minimum V₀ is $50, so a $5 trade moves the price ≤10¢ until 90% of the Window. In practice Up or down qualifies only on large graduated coins (Q ≈ $83k), so Above a market cap is the everyday Template.
- **Outcomes:** YES, NO, or **Split** (every share pays 50¢) on a Tie, a thin Reading at either end, or Expired (no settle within 24 hours of the end Reading). Unmatched doesn't apply.
- **Fee:** phase 1 uses Predict's fixed 2% on the USDC leg (half to Predict's DAO, half to the creator, which is our Crank, in mock USDC). Phase 2 uses a flat 5% per market, split 80% vault / 10% the Streamer who opened it (paid at settle) / 10% the product. The Crank, Kora and rent float come out of the product's 10%.
- Phase 1 Predict specifics the design accepts: `end_ts` = Cutoff. A market must be created at least 300 s before `end_ts`, so the Crank creates Up or down before its start Reading and deposits the seed only when the start lookback closes (swaps fail with `l_zero = 0` until then). Deposits are permissionless, so a stranger could seed early; this is disclosed. The Liquidity cap is advisory in phase 1.

#### Crank service

- One service with two roles on two hosts, each with its own RPC provider:
  - **Sampler:** writes Samples every slot only during lookbacks and posts Pyth SOL/USD at the pinned time. Each Sample goes to two staked (SWQoS) RPCs as a v0 transaction, with a dynamic priority fee at the 75th percentile and a hard cap per Reading. No Jito.
  - **Market keeper** (phase 1; one leader, one standby on heartbeat): creates Predict markets, computes the seed, deposits the $50 seed when the start lookback closes, calls `resolve_market` from the Readings, sends Split top-ups and calls `harvest` as a convenience in phase 2.
- **Phase 1 Split:** resolve No; snapshot YES holders with `getProgramAccounts` on the YES mint at a slot no earlier than the resolve, leaving out the pool's own YES; send 0.5 mock USDC per share, creating token accounts where needed; publish the snapshot (slot, holders, amounts) for the Check.
- Resolve within 10 minutes of the end Reading or the market shows Late. Heartbeats drive the "Crank delayed" banner, and no new markets open while it shows.
- Keys live in Solana Keychain: a sampler key that only pays fees, and a phase 1 resolver key that is new each game day. Phase 2 has two allowlisted sampler keys and no resolver.
- Cost is about 0.1 SOL a game day in fees plus about 0.3 SOL of refundable rent at peak, paid by us in phase 1.
- Phase 1 Streamer requests arrive from the Streamer console as wallet-signed messages, checked against the curated Streamer allowlist and the per-Stream limit.

#### Slate service (long-running server, separate from the Crank)

- Polls Jupiter's Prediction API with our key: every 5 s for Games that are live or held, every 30 s for upcoming ones, every 5 minutes for the Slate list. Polymarket's own feeds are never used.
- **Slate building:** a config allowlist of Jupiter league slugs (Champions League, Europa League, Premier League, La Liga, Serie A, Bundesliga, Ligue 1, Championship, checked against the API at build time), Games whose moneyline volume is at least about $10k, and the 06:00–06:00 UTC game day with the carry-over rules.
- **Team registry:** config built by a script from Jupiter's events and fixed by hand. Each Team maps to `(league slug, abbreviation)` pairs and aliases, and gives the `/t/<team>` slugs.
- **Push:** one SSE stream per browser (Slate, prices, scores, staleness), plus cached JSON for a 5 s polling fallback. At launch it also holds one `programSubscribe` each on Jupiter Position accounts, Predict markets and the Readings program, and fans them out on the same stream. In the demo, browsers subscribe directly with a domain-restricted Helius key.
- **Jupiter proxy:** the only path to Jupiter orders, sells and claims. Before it builds a Game order it checks the region tier, the OFAC result for the wallet and the stored self-declaration. It refuses anything below Full and never widens access.
- **Accounts:** the session (Privy token or SIWS, 30-day rolling httpOnly cookie), Follows keyed by pubkey, acknowledgements (timestamp, IP country), share attribution (first touch, 30 days) and Open Graph image rendering.
- Running cost is about $85 a month for the demo and about $600 a month at 1,000 Traders.

#### Frontend

- New workspace package on `@solana/kit` 8.6, `@solana/kit-plugin-wallet` and `@solana/react` 8.6 (not `@solana/react-hooks`, which is the stale path). Trades are v0, because Kora rejects v1 and wallet v1 support is uneven. Each transaction names its chain (`solana:mainnet` / `solana:devnet`) through Wallet Standard. The Trader never sees the word "cluster". The Predict SDK depends on web3.js, so it is either bridged or replaced by a Codama client generated from the IDL.
- **Data sources:** Game prices and scores from the Slate service. Game positions from the Trader's Jupiter Position accounts on chain (owner filter), with mark value = contracts × cached price, and `/positions` fetched through the proxy on load and after each trade for cost basis, fees and claimable. A Game flips to Claimable when its `MarketResult` PDA (seed from the position's `marketIdHash`) appears. Stream markets, Readings and countdowns come from chain subscriptions. Countdowns use the browser clock plus a server offset taken on load.
- **Freshness:** Game prices and scores 5 s; positions and Stream prices within one slot; countdowns every second. Past twice its target a price greys with "as of …". One banner per source that is down ("Game prices delayed", "Scores delayed", "Crank delayed"). No Game buy on a cached price older than 30 s.
- **Trade ticket:** builds the exact transaction, simulates it with `sigVerify: false`, and refuses to sign on `err`. Stream trades set `min_output` = simulated output × (1 − tolerance), 2% by default, which Predict enforces. Stream trades go through a trusted SWQoS RPC with `jitodontfront`. Predict's float `estimateSwapOutput` is for display only. Game trades re-quote from Jupiter at build time, and the ticket says the simulation covers only the deposit.
- **Wallets:** one Sign in button. Continue with email gives a Privy embedded wallet with email codes first (Google only in a real browser). Use a wallet lists installed Wallet Standard wallets and signs in with `solana:signIn`, falling back to `signMessage`. One wallet per Trader. The Privy confirm modal is hidden, so the ticket is the confirm. A Privy spend policy caps each trade at $500. Export key sits in the account menu.
- **Fees:** Games are paid by the Trader in SOL (Jupiter has no fee payer). Stream trades are sponsored by Kora: free in phase 1; in phase 2 paid in USDC, with Kora fronting about 0.002 SOL rent per token account and getting it back at close. The "Get USDC" swap uses Jupiter's swap API with no `payer` or referral, so Jupiter's gasless sponsorship stays on (about $10+ swaps), keeping about 0.02 SOL. The "Get demo USDC" button calls Predict's faucet in phase 1. Predict's mint service sets the grant and pays for the transaction and the Trader's token account. The planned Kora sponsorship for the faucet requires an upstream API change. No card on-ramp.
- **Money display ([ADR 0007](../../docs/adr/0007-cents-are-the-price-usdc-is-the-money.md)):** prices and chances in cents, amounts in $, "USDC" named at deposits and balances, the buy button shows $. Demo USDC is never summed with USDC and never shown as dollars on share cards.

#### The Game-day screen (from the prototype the user chose: the timeline layout, cut to core workflows)

- **Header on every tab:** value and profit/loss for Games (USDC) and Streams (Demo USDC), plus cash balances (Available, In positions, Max win / Max loss), each split real and demo in phase 1. No separate nav bar.
- **Positions (default):** Ready to claim (one Claim per settled position); Your positions, next to settle first (what, one-line status such as "Live 61'", "Closes in 93s" or "Full time, waiting for Polymarket", value, P/L, Sell; dot green/amber/grey; small "Demo" tag on Stream rows); Find a market (the rail, plus unheld live Streams). Behind four links: **What if**, **Win and loss limits**, **Liquidity** (Predict or vault positions, outside the totals), **How things settle**.
- **Games tab:** league chips, then Live now, Later today, Finished. Each card has the score, three tappable prices and Follow. Ordering and the row/tile split follow the Slate decisions above.
- **Streams tab:** live-coin row, player box, Streamer, the holdings disclosure, one card per market (chance, chart, countdown or result YES/NO/Split, Yes/No buttons in cents, held position with Sell or Claim).
- **Detail panel** (tap any row or card): ticket with the simulated preview and slippage, the settlement label and "Who settles this?", the phase 1 Check, Share, Follow and the Demo badge. The first-trade path runs in place: Sign in → faucet or Deposit → "Before your first trade" → Buy.
- **Exposure**, per currency: value if sold now, most to win, most to lose. A Split counts as 50¢ a share on the screen and at claim. The Liquidity card is never in Exposure. What if recomputes Exposure for picked Game results and prices nothing.
- **States and banners:** "Opens in …" / trading / closed / YES / NO / Split / Late / "Split (topped up by our crank)" / "Split: too few Samples"; Game Live / Full time, waiting for Polymarket / Claimable. Read-only and block pages per tier. "Your wallet doesn't support the demo network".
- Price alerts and settlement notifications are settings, not on the screen, and are not in the demo build.

The prototype's view-model shapes record the state decisions. They are trimmed here and come from the throwaway prototype:

```ts
type GameStatus = "upcoming" | "live" | "awaiting" | "claimable" | "done";
type MarketStatus = "opens" | "trading" | "closed" | "yes" | "no" | "split";
type Line = { value: number; maxWin: number; maxLoss: number; claimable: number };
type Exposure = { real: Line; demo: Line }; // never summed
type RailItem = { id: string; kind: "game" | "stream"; ref: string; title: string; why: string };
type Preview = { out: number; avg: number; impact: number; fee: number; minOut: number; payout: number };
```

#### Eligibility and legal posture (config beside the Slate allowlist)

- **Tiers:**
  - **Nothing:** block page. Comprehensively sanctioned places (Cuba, Iran, North Korea, Syria, Crimea/Donetsk/Luhansk) and the rest of the sanctions catch-all in Jupiter's Terms.
  - **Games read-only:** the union of Jupiter's API block, Jupiter's Terms list and Polymarket's blocked and close-only lists, plus Vietnam.
  - **Full:** everywhere else.
- Phase 1 Stream markets are open in every tier except Nothing.
- **Checks:** the tier comes from the host's edge geo header before render. The proxy refuses Game orders below Full. The wallet is screened against OFAC SDN crypto addresses silently at sign-in, and a hit makes Games read-only. There is a one-time self-declaration before the first Game trade and no KYC in phase 1.
- **Data display:** plain-text team names from market titles, never crests or league marks; `team.color` may be used as an accent; the delayed-score line. If Jupiter refuses display rights, cards drop the score and keep prices and positions.
- **Disclosures:** the settlement label and popover on every position (in the detail panel); the Demo badge; the Predict disclosure sheet before the first Stream trade; the About settlement page; the Known risks page (see Further Notes).

#### Streamer flow

- A **Stream** is (platform URL, coin mint, Streamer wallet). It is verified by a one-time code in the title or description, or on Pump.fun by matching `creatorAddress` from Pump.fun's livestream API (undocumented, so the code is always the fallback). No market opens on an unverified Stream.
- **Holdings disclosure:** read live from the Streamer's linked wallet and the coin's creator wallet. Badge at ≥5%.
- Phase 1: a curated Streamer allowlist; we pick the demo coin; the console sends signed requests to the Crank. Phase 2: Streamer-signed `open_market` sponsored by Kora, with rent from the product's share. The program checks a verified Streamer PDA (flag set only by the Squads-held registry authority), the Template rules and V₀ from the vault.
- When a Stream ends, its open markets run to their own end time.
- The **overlay** is a browser-source URL showing live prices, a short link and QR tagged with the Streamer, and the result. **Copy for chat** gives a one-line market post. Attribution is first touch, tied to the wallet at sign-in, and never paid.

#### LP vault (phase 2)

- SPL shares minted and burned by the vault PDA. Deposits and withdrawals are queued. At the end of the game day the vault stops seeding, waits for every market to settle (bounded at about 26 h by the Expired Split), then a permissionless `roll_epoch`, which fails while any market is open, executes the queue at plain-USDC NAV. No withdrawal fee.
- V₀ = min(Liquidity cap, 2% of epoch NAV, the coin's remaining headroom). Below $50 the Template greys out ("Not enough liquidity"). Per-coin headroom: total V₀ across a coin's open markets stays within one Liquidity cap at the smallest d. A TVL cap starts low.
- Permissionless `harvest` merges released YES+NO pairs back to idle USDC. `settle` redeems leftovers and closes the vault's position, so correctness never depends on `harvest`.
- A deposit allowlist holds only the treasury until the legal gate clears. The Squads 2-of-3 holds the allowlist and the TVL cap. No first-loss tranche.

#### Sharing

- Share a market, a position (side, entry in cents, current or result, return as a percentage, $ opt-in) or a game-day recap (after 06:00 UTC). No address; the sharer is "a Trader". Server-rendered Open Graph images. The Share sheet offers Copy link, X, Telegram and the native share sheet.
- Links open the screen with that market's detail over the visitor's first screen, under the visitor's own tier. The block page still lets the preview render where the link is posted.
- `/t/<team>` and `/l/<league>` add a local Follow with Undo.
- Demo build: market links, position cards, the Share sheet, Team/league links, and the overlay short link and QR. After the demo: the recap and the Streamer attribution stats.

## Testing Decisions

A good test drives a seam the way its real caller does and asserts only what that caller can observe: the view a Trader would see, the HTTP or SSE response a browser would get, the result reported onchain, the balances after an instruction. Tests never assert internal helpers, call order or private state. Real fakes go at the edges we don't own (Jupiter's API, the clock, pool prices), not mocks of our own modules. Every property listed in the map's tickets as "to re-prove in Rust" is a named test at the seam below that owns it. The Foundry fuzz and invariant suites in this repo's `readings` contracts are prior art: they carry over as properties, not as a line-by-line port.

Four seams, one per deployable:

1. **Screen model** (frontend). A pure function from a snapshot of sources (Slate cache, Jupiter Position accounts and `/positions` data, `MarketResult` presence, Predict market accounts, Reading accounts, Follows, region tier, OFAC result, clock) to the screen's view: Positions ordering and states, Exposure per currency (never summed, Split at 50¢, Liquidity excluded), What if, the discovery rail order and exclusions, Game ordering and row/tile split, staleness greying and the 30 s buy block, banners, buy-button state (Sign in / faucet / Deposit / read-only / Buy), and the trade preview including `min_output`. Prior art: the prototype's in-memory model, whose scenes (live, new, stale, crank-late, readonly, blocked, no-devnet) become fixture cases. Components stay thin over this model and get no logic tests of their own.
2. **Slate service HTTP/SSE contract**, against a fake Jupiter that serves recorded responses and can go slow or down. It covers Slate building (allowlist, volume floor, game-day boundary, carry-over of live and held Games), Team registry resolution, poll cadence and staleness flags on the SSE stream, rate use growing with trades rather than watchers, and the proxy refusing Game orders for read-only or Nothing tiers, OFAC hits and missing self-declarations (it must never build an order the tier forbids). It also covers sessions, the Follow merge at sign-in, and acknowledgement storage.
3. **Readings program + Crank**, run together in LiteSVM (instruction level) and Surfpool (mainnet fork with time travel), driven by scripted pool prices on a forked bonding curve and PumpSwap pool. Assert what result is reported for a given price path: YES, NO, Tie → Split, thin data → Split, graduation inside a market; the phase 1 Split top-up amounts and snapshot; Late after 10 minutes; duplicate resolves failing harmlessly; standby takeover. Program properties: only allowlisted keys write Samples; one Sample per slot; Readings write-once; the median of in-lookback Samples; thin or uncovered lookbacks flagged; only canonical venues read; only the multisig changes the allowlist; a closed Reading can't be reopened. The browser Check reuses the math crate, so the Check and the program agree by construction.
4. **Phase 2 fork** instructions in LiteSVM, with Trident for invariants, plus the **math crate** under proptest and cargo-fuzz (median, coverage, market cap with per-mint supply, Liquidity cap, seed price, Split pricing). Properties: no swap before open or after the Cutoff; V₀ ≤ min(Liquidity cap, 2% NAV, headroom); `min_output` enforced net of fee; a Split pays exactly 50¢; payouts and withdrawals never exceed the vault; shares mint and burn only in `roll_epoch` with no market open; `settle` returns the vault's whole position; only allowlisted depositors while the allowlist is on; the fee splits exactly 80/10/10 and the Streamer's and product's shares never draw on the vault; closing a token account returns rent to whoever fronted it; `open_market` only for a verified Streamer PDA on its own mint; a mirrored pair opens both sides or neither; at most one Up or down and one pair per Stream; only the registry authority sets the verified flag. Predict's 266 existing tests stay green on the fork.

Build checks that are not tests but must pass before the related work is called done: `@solana/kit-plugin-wallet` discovers Privy's wallet (through `registerWallet` if needed), and Kora co-signs a v0 transaction signed by the Privy wallet. If either fails, Privy's own SDK becomes the signer alongside the kit wallet plugin.

## Out of Scope

- Building the phase 2 fork, the LP vault or Streamer-signed `open_market` before the real-money gate below. They are specified here so phase 1 doesn't close them off.
- Our own football market, an Oracle-reported fallback, or any score feed of our own. If Jupiter's beta fails, Games go read-only or hide.
- Combos across Games priced by us or backed by the LP vault. The read-only What if view replaces them. Polymarket's own combos may come back only as ordinary Jupiter positions.
- Buying Game markets beyond the three results (totals, spreads, exact score). Held positions in them still show, sell and claim.
- Sports beyond football and leagues outside the allowlist. Non-football Jupiter positions are not shown.
- Following Streamers or coins.
- More Template shapes ("touches X before T", price bands, "when the Stream ends") and Streamer-reported questions.
- Pumpcade markets on the screen. Its settlement doesn't meet the rule, and it can't be traded from outside.
- Trader referral rewards, Blinks, a card or fiat on-ramp, Telegram login, linking several wallets to one Trader, and KYC in phase 1.
- Polymarket's own data feeds, team crests or league marks.
- Selling to token teams (white-label), NEAR, and Base.

## Further Notes

**Known risks** (published as a public page and on How things settle):

1. Jupiter's Prediction API is in beta, so a Game falls back to read-only or hides.
2. Games are settled by trusting Polymarket and Jupiter's result-writing key, and Jupiter's program is upgradeable.
3. Predict is unaudited, with a one-key upgrade authority.
4. Our Crank reports Stream results in phase 1. Each report is checkable, but a wrong report can't be undone.
5. Rights to display scores and cache Jupiter data are unconfirmed, and so is coverage of Polymarket-sourced data under Polymarket's Terms.
6. Stream markets with an LP vault likely match the facts of the CFTC's 2022 Polymarket order, so there is no real-money Stream market and no public LP deposits without a legal opinion.
7. The IP block can be evaded, and there is no KYC.
8. Vietnam's local law bans online betting.

The spec states this posture. It does not claim the posture is sufficient, and none of it is legal advice.

**Launch conditions (not build tasks):**

- Jupiter's written OK to display and cache Prediction API data, to proxy with our key, and on whether to forward Trader IPs. The hackathon demo runs before the answer and says so.
- The phase 2 real-money gate: a written legal opinion for our operating jurisdiction, an audit of the Predict fork, and eligibility controls at the level that opinion requires. All three must hold before any Stream market takes USDC or the LP vault takes outside deposits.

**Economics, for tuning later:** the dynamic pm-AMM loses about half of V₀ to arbitrage over a market's life before fees. At 5% a market breaks even at about 5× V₀ of turnover (about 6.25× after the vault's 80% share), so about $250 of trading on a $50 market. The product earns only its 10% of phase 2 Stream fees, and nothing on Games or in phase 1. The 5% default is retuned once volume is measured.

**Known gaps disclosed in phase 1:** a stranger can seed a Predict market early; NO holders are overpaid by 50¢ on a topped-up Split (free on devnet); an unresolved market leaves only pair redemption; Predict can't pause, so open markets keep trading under "Crank delayed".

**Unverified, to confirm during the build:** in-play behaviour of Jupiter's scores endpoint and real fills; whether Phantom or Solflare sign on devnet through Wallet Standard; the Pump.fun livestream API's stability; staked-RPC plan prices; compute units of the ported maths in the fork; mapping a Jupiter `POLY-…` id to its `marketIdHash` before anyone holds the market (it is currently known only from a held position).

**Decisions behind this spec** are in the map's Decisions so far, with [ADR 0005](../../docs/adr/0005-crank-recorded-samples-and-a-median-reading.md) (Samples and a median Reading), [ADR 0006](../../docs/adr/0006-stream-markets-trade-on-a-dynamic-pm-amm.md) (the dynamic pm-AMM) and [ADR 0007](../../docs/adr/0007-cents-are-the-price-usdc-is-the-money.md) (cents and USDC). The throwaway prototype of the screen is in this repo's prototype routes under `game-day-screen`.
