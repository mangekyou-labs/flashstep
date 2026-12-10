# The Streamer flow

Label: wayfinder:grilling
Type: grilling
Status: resolved
Blocked by: 05, 18
Assignee: MrSufferer

## Question

How does a Streamer link a Stream (Pump.fun or elsewhere) to a coin and open Stream markets from Templates mid-stream, and how do the Stream and the Game-day screen sit together for a Trader (link, overlay, or embedded player)? What stops a Streamer from opening markets on a coin they're about to move (for example the coin's creator or a large holder), and what, if anything, does the Streamer get (a cut of the product's 20% of the fee, set in [The money](09-the-money.md); [The LP vault](18-the-lp-vault.md) gives the Streamer no special role in the vault)?

The Liquidity cap (from [The Stream market Templates](05-the-stream-market-templates.md), carried onto the pm-AMM by [How Stream markets trade on the pm-AMM](17-how-stream-markets-trade-on-the-pm-amm.md)) keeps every market's payout under the cost of moving its Reading, and the Streamer trades like any Trader. The open question here is whether that is enough for a Streamer who holds a big bag of the coin, or whether coin creators and large holders need a further rule.

## Solana skills

solana-dev: programs/design-patterns.md (who may open a market, Streamer accounts as PDAs), frontend.md (the open-market flow from a wallet), kora.md (if Streamers open markets without holding SOL).

## Resolution

Resolved 2026-12-07 by grilling. Pump.fun facts were checked live on 2026-12-07 (response headers and the unofficial API). No research file was written; the facts are listed here.

**The Liquidity cap is not enough on its own against a holder.** The cap prices moving a Reading at the round-trip fee (about 1.2% × Q × d), which assumes the manipulator buys and then sells back. A holder who was going to sell anyway can push the price down for almost nothing extra. On Pump.fun the Streamer is usually the coin's creator, who is also its biggest holder. Per-coin headroom ([The LP vault](18-the-lp-vault.md)) already limits the vault's loss on one coin to about one Liquidity cap at a time. The rules below take away the holder's main advantage, which is choosing the side, and show Traders what is left.

- **Creators and holders may be Streamers.** A ban would rule out the usual Pump.fun Stream, and a second wallet gets around it.
- **A Streamer picks the moment, never the side.** Opening Above a market cap always opens a threshold together with its mirror: −20% with +20%, and −50% with 2×. If one side of a pair isn't offered (its seed falls outside 10¢–90¢, or the coin has no headroom left), the pair isn't offered. Up or down is already two-sided. The pair shares the coin's single Liquidity cap through the per-coin headroom rule.
- **Holdings are disclosed.** Every Stream market card shows "Streamer holds X% of supply · creator holds Y%", read live from the Streamer's linked wallet and the coin's creator wallet. A badge appears at ≥5%, labelled "known wallets only".
- **Streamers may trade their own markets** like any Trader. A ban can't be enforced, so the card shows the position the Streamer's wallet holds in that market.

**Linking a Stream to a coin.** A Stream is (platform URL, coin mint, Streamer wallet). No market opens on a Stream until the link is verified, because an unverified link would let an impersonator open markets in a famous Streamer's name and collect the fee share.
- *Any platform:* the Streamer puts a one-time code in the stream's title or description, and our backend checks it.
- *Pump.fun shortcut:* `livestream-api.pump.fun/livestream?mintId=<mint>` returns the stream's `creatorAddress`. If that matches the Streamer's wallet, the Stream is verified at once, and the match also supplies the creator wallet for the disclosure. The API is undocumented and may change, so the title code is always the fallback.

**Opening a market.**
- *Phase 1:* Streamers come from an allowlist we curate, and we pick the demo coin. In the **Streamer console** the Streamer signs in by signing a message with their wallet, then picks Up or down or a mirrored pair. The console sends the signed request to the Crank. The Crank's resolver key creates and seeds the Predict market, as [Running the crank](14-running-the-crank.md) describes. The Streamer has no onchain role.
- *Phase 2:* the Streamer signs `open_market` themselves, and Kora sponsors the fee so they need no SOL. Account rent comes from the product's share and is refunded when the market closes. The program checks:
  - the Streamer PDA (linked Stream and mint, and a verified flag written by a registry authority held by the Squads 2-of-3);
  - the Template rules;
  - V₀ from the vault.

  Opening decides nothing, so the Crank still "can delay, never decide".
- **Limit per Stream:** at most one Up or down and one mirrored Above-a-market-cap pair open at a time. The money is already limited by per-coin headroom and the 2%-of-NAV rule.
- **When a Stream ends**, its open markets run to their own end time. The program can't see a Stream end.

**What the Streamer gets.** A share of the fees on the markets they open, taken out of the product's 20%. The suggested figure is half of it, which is 10% of each fee. It is paid at `settle`, in phase 2 only. Phase 1 pays nothing, because its fees are mock USDC. [The money](09-the-money.md) fixes the figure. Pay tied to volume doesn't give the Streamer any extra reason to rig an outcome.

**How the Stream and the Game-day screen sit together.**
- On the Game-day screen, each Stream is a **card** showing a Live badge, the thumbnail, the title and the Trader's positions. No video plays inline. An overlay or video on the main screen was rejected because it crowds out the Games.
- On a Stream's own page:
  - YouTube, Twitch and Kick get an embedded player. Twitch needs a `parent=<our domain>` parameter.
  - **Pump.fun gets a thumbnail and a "Watch on Pump.fun" link.** The coin page can't be embedded (`X-Frame-Options: SAMEORIGIN`, `frame-ancestors 'self'`). Its HLS playlists on `clips.pump.fun` load without a login, but browser access from our domain (CORS) and the terms for reuse are unverified, so we don't play them.
- **Overlay for the broadcast:** the Streamer console gives the Streamer a browser-source URL for their streaming software. It shows live prices on their open markets, a short link to each market and the result when one settles, on any platform that accepts a browser source. How viewers reach the screen and share wins stays in the **Sharing and growth** fog.
- `frontend-api-v3.pump.fun/coins/currently-live` lists live Pump.fun streams with their mint. Whether to use it to suggest Streams to a Trader is for [The Slate and discovery](20-the-slate-and-discovery.md).

**Glossary:** **Streamer** updated: proven to control the Stream, picks when but never which side, may be the creator or hold the coin, and the screen shows what their known wallets hold.

Properties to re-prove in Rust (phase 2):
- `open_market` succeeds only for a verified Streamer PDA on its own linked mint;
- opening one side of an Above-a-market-cap pair opens the other side, or neither opens;
- at most one Up or down and one pair are open per Stream at a time;
- only the registry authority sets the verified flag;
- the Streamer's fee share comes out of the product's share, never out of the vault's.
