# Sharing and growth

Label: wayfinder:grilling
Type: grilling
Status: resolved
Blocked by: 29
Assignee: MrSufferer

## Question

How do a Stream's audience and a Team's fans reach the Game-day screen, and how do they leave with something worth sharing? Cover the following:

- What a Trader can share: a market, a position, a settled win, their whole game day. What each share looks like (an Open Graph card, an image) and where it's made to land (X, Telegram, a Stream chat).
- What someone opening a shared link sees, with and without a wallet ([Trader sign-in and onboarding](29-trader-sign-in-and-onboarding.md)), and in a read-only region.
- How the Streamer's browser-source overlay and short market links ([The Streamer flow](08-the-streamer-flow.md)) feed into this, and whether a Streamer gets credit for Traders they bring beyond the suggested fee share in [The money](09-the-money.md).
- Whether there is any referral reward, and if so who pays it, given the product earns nothing on Games and nothing in phase 1.
- Which of these is in the hackathon demo and which waits.

## Resolution

Resolved 2026-12-07 by grilling.

- **What a Trader can share:**
  - **A market:** any Game or Stream market's link.
  - **A position:** open or settled. It shows the side, the entry price in cents, and the current price or the result. The return shows as a percentage; dollar amounts appear only if the Trader switches them on.
  - **A game-day recap:** offered after the game day ends at 06:00 UTC. It shows the settled positions and the net result as a percentage.
  - No share ever shows a wallet address; the sharer appears as "a Trader".
- **How a share looks:** a link whose Open Graph image our server renders. The **Share** sheet offers Copy link, Post on X, Telegram, and the device's native share menu where there is one.
  - Cards follow [Legal posture and eligibility](22-legal-posture-and-eligibility.md): plain-text team names with no crests, `team.color` allowed as an accent, "Settled by Polymarket" or "Demo" on the card.
  - Prices are in cents. Demo USDC is never shown as dollars.
  - No "bet" or "odds" wording.
- **What a link opens:** the Game-day screen with that market's detail open, over the visitor's own first screen.
  - A position or recap link shows the shared card at the top of the market detail, never the sharer's live position.
  - A signed-out visitor can do everything [Trader sign-in and onboarding](29-trader-sign-in-and-onboarding.md) allows.
  - A settled or expired market shows its result and the discovery rail's live suggestions.
  - In a Games read-only region, the Game buy button is replaced by "Games aren't available in your region". The Nothing tier gets the block page, while the preview image still renders where the link is posted.
- **Team and league links:** `/t/<team>` and `/l/<league>`, with slugs from the Team registry ([The Slate and discovery](20-the-slate-and-discovery.md)). Each adds a local Follow with an "Undo" toast and shows that Team's Games today or its next Game.
- **Streamer overlay and short links** ([The Streamer flow](08-the-streamer-flow.md)): each Stream market gets a short link tagged with its Streamer.
  - The overlay shows that link and a QR code beside the live price and the result.
  - The Streamer console has **Copy for chat**, giving one line such as "Will $COIN be up in 15 min? 52¢ → link".
- **Streamer credit:** attribution is recorded and never paid.
  - First touch wins. It is kept 30 days in a cookie and tied to the wallet at sign-in.
  - The console shows "Traders you brought" and their volume.
  - The Streamer's pay stays the 10% fee share from [The money](09-the-money.md). The product earns nothing in phase 1 or on Games, and paying per sign-up invites fake accounts.
- **No Trader referral rewards** and **no Blinks**: both are ruled out of scope on the map. Referral rewards have nothing to pay from, a Jupiter swap referral would switch off the gasless SOL top-up, and they are a gambling-style promotion under 22. Blinks can't run the simulated preview, the first-trade sheets or the Game eligibility proxy, and they need registry approval.
- **Hackathon demo:** market links with Open Graph cards, position and win cards, the Share sheet, Team and league links, and the overlay's short link and QR. Specified now but built after the demo: the game-day recap and the Streamer's attribution stats.

Feeds [The Game-day screen](06-the-game-day-screen.md): the Share sheet and the deep-linked market detail.
