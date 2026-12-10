# How the Game works

Label: wayfinder:grilling
Type: grilling
Status: resolved
Blocked by: 13
Assignee: MrSufferer

## Question

Which match is the Game, which layer holds the Trader's position on it (an existing market read in or traded through, such as Kalshi on Solana or Polymarket, or our own market), who or what settles it, and how does it sit on the Game-day screen beside Streams that settle themselves? Pumpcade already settles sports from Sportradar, Polymarket and Kalshi ([research 04](../research/04-pumpcade-mainnet-and-resolution.md)), so also say why a Trader holds the Game through us rather than there.

## Solana skills

solana-dev: kit/overview.md (reading or trading an existing Solana market from the screen), programs/anchor.md (only if the Game is our own Oracle-reported market).

## Resolution

> **Superseded in part on 2026-11-20** by [Realign the map with the startup request](15-realign-the-map-with-the-startup-request.md): one curated Game per day becomes a Slate of Games the Trader Follows, and the Game is no longer pinned alone; [The Slate and discovery](20-the-slate-and-discovery.md) redecides which Games and markets show. Buy, sell and claim in-screen, USDC, the "Settled by Polymarket" label and states, read-only regions and no fallback market stand. The edge over Pumpcade is now several Games and Streams on one screen with their Exposure.
>
> **Also superseded in part on 2026-12-07** by [Legal posture and eligibility](22-legal-posture-and-eligibility.md): the read-only regions widen from US and South Korea to the union of Jupiter's and Polymarket's lists plus Vietnam, and sanctioned places see nothing.

Resolved 2026-11-18 by grilling. The layer was already set by [Aggregate an existing layer or port our contracts](04-aggregate-an-existing-layer-or-port-our-contracts.md): Jupiter's Prediction API over a Polymarket football match, settled by Polymarket.

- **Which match:** curated. We pick one Jupiter football event per game day by config (an event id such as `POLY-1307204`), chosen from `filter=upcoming` with a `closeTime`, since the `live` flag can be stale. Every Trader sees the same Game. Neither Traders nor Streamers choose matches.
- **What is tradable:** all three binary markets of the match (home wins, draw, away wins), Yes or No on each. No props (totals, scorers).
- **What the Trader does in-screen:** buy (`POST /orders`), sell to close early, and claim (`POST /positions/{pk}/claim`), all signed with the same Solana wallet as Stream markets. No link out to Jupiter.
- **How it sits on the screen:** pinned at the top as the long-running position, with the short-lived Stream cards below. It shows the live score with period and minute from `/events/scores`, the label "Settled by Polymarket", and the states **Live → Full time, awaiting Polymarket → Claimable**. [The Game-day screen](06-the-game-day-screen.md) takes these states and the label as given. The visuals stay open there.
- **Why through us, not Pumpcade:** (1) real Polymarket liquidity and odds, with a real USDC position the Trader owns, where Pumpcade offers an admin-settled copy in a freezable contest token; (2) the Game sits on the same screen as the Trader's Stream positions. The spec says plainly that the Game alone is no better than holding it on Jupiter directly; the edge is putting it with the Streams.
- **Currency:** USDC as Jupiter's deposit mint. [The money](09-the-money.md) decides Stream markets' currency and any fee, and should keep the Trader in one currency.
- **Blocked regions:** for US and South Korea IPs the Game card is read-only (price, score, any existing position). Stream markets are unaffected. A blocked Game never blocks the screen.
- **No fallback market:** no Oracle-reported football market of our own. It would bring back a reporter, a dispute path and a licensed score feed. If Jupiter's beta fails, the card falls back to read-only Polymarket Gamma data or hides. The Game is optional; the screen stands on the Streams.

Glossary: **Game** sharpened (curated one-per-game-day football match, settled by its own market).
