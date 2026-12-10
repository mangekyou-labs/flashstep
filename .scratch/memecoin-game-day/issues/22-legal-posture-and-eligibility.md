# Legal posture and eligibility

Label: wayfinder:grilling
Type: grilling
Status: resolved
Blocked by: 21, 18
Assignee: MrSufferer

## Question

Given [Eligibility, jurisdiction and sports data terms](21-eligibility-jurisdiction-and-sports-data-terms.md), what posture does the spec state? Cover the following:

- Which regions see the product read-only, and which see nothing.
- How eligibility is checked (IP geoblock, wallet screening, attestation) and where, for Games, Stream markets and the LP vault separately.
- Which score and team data the screen shows, and under what licence.
- What the screen tells a Trader about who settles each position and what risk they carry.
- How the demo states that Stream markets run on Predict, an unaudited third-party program whose upgrade authority is one key, and that our crank key reports their results ([Use Predict or build our own pm-AMM](25-use-predict-or-build-our-own-pm-amm.md)). Predict's mainnet deployment is a "trust-based POC", so the demo stays on devnet.
- Which risks the hackathon build knowingly accepts and states plainly, rather than resolves.

## Resolution

Resolved 2026-12-07 by grilling, from the findings of [Eligibility, jurisdiction and sports data terms](21-eligibility-jurisdiction-and-sports-data-terms.md). Not legal advice; the spec states this posture, it doesn't claim it is sufficient.

- **Three region tiers**, kept in config beside the Slate allowlist:
  - **Nothing** (a block page, no screen): comprehensively sanctioned places (Cuba, Iran, North Korea, Syria, Crimea/Donetsk/Luhansk) and the rest of the US/UK/EU sanctions catch-all in Jupiter's Terms.
  - **Games read-only**: the union of Jupiter's API block (US, South Korea), Jupiter's Terms list (Taiwan, Singapore, Myanmar and others) and Polymarket's blocked and close-only lists (UK, France, Germany, Italy, Poland, Australia, Belgium, Thailand and others), plus **Vietnam** as our own local-law addition. We take the union because which list binds a Jupiter-routed order is unverified. This widens the US and South Korea list set in [How the Game works](07-how-the-game-works.md).
  - **Full**: everywhere else.
- **Phase 1 Stream markets** (devnet Predict, Demo USDC with no value) are tradable in every tier except Nothing, including the US, so a US judge can try the whole Stream loop. They carry a permanent **Demo** badge, and Demo USDC is never summed with USDC ([The money](09-the-money.md)).
- **Eligibility checks for Games**: (1) IP country from the host's edge geo header sets the tier before render; (2) our server proxies Jupiter (the API key can't be in the browser) and refuses to build a Game order for a read-only or blocked tier, so the proxy never widens access; (3) the wallet is screened against the OFAC SDN list of crypto addresses before any Game order, and a hit makes it read-only; (4) a one-time self-declaration before a wallet's first Game trade ("not in a restricted region, no VPN"); (5) no KYC or attestation in phase 1. The LP vault stays treasury-only ([The LP vault](18-the-lp-vault.md)); who may deposit afterwards is set by the phase 2 legal opinion.
- **Score and team data**: Jupiter's `/events/scores` and plain-text team names from market titles, with "Score via Jupiter from Polymarket, may be delayed" under the score. Never `team.imageUrl` (crests) or league marks; `team.color` may be used as an accent. If Jupiter refuses permission to display its data, the card drops the score and keeps prices and positions.
- **Jupiter's written OK is a launch condition**, not a map ticket: ask whether we may display and cache Prediction API data, whether proxying with our key is fine, and whether they want Trader IPs forwarded. The hackathon demo runs before the answer and says so.
- **Settlement label and "Who settles this?" popover on every position:**
  - Game: "Polymarket market via Jupiter (beta). Settled by Polymarket." The popover says Jupiter writes the result onchain about a minute after Polymarket closes, that Jupiter's program is upgradeable, that disputes go to Polymarket, and that the $1 per contract is claimed through Jupiter.
  - Stream (phase 1): "Demo. Settled by our crank from Readings."
  - Both popovers give the market's worst case in dollars, the same figure Exposure shows for most they can lose.
- **Predict disclosure in the demo**: the Demo badge on every Stream market; a one-time sheet before a wallet's first Stream trade (devnet, Demo USDC has no value, runs on Predict, which is unaudited and upgradeable by one key, our crank key reports the result, each report can be Checked against the Readings, phase 2 replaces this); an **About settlement** page naming Predict's program id and upgrade authority, our crank's resolver keys and the mainnet Readings program. Predict's mainnet "trust-based POC" is never used.
- **Known risks**, a section of the spec mirrored on a public page: (1) Jupiter's Prediction API is beta, so a Game falls back to read-only or hides; (2) Games are settled by trusting Polymarket and Jupiter's result-writing key; (3) Predict is unaudited with a one-key upgrade authority; (4) our crank reports Stream results in phase 1; (5) rights to display scores and cache Jupiter data are unconfirmed; (6) Stream markets with an LP vault likely match the CFTC's 2022 Polymarket order, so there is no real-money Stream market and no public LP deposits without a legal opinion; (7) the IP block can be evaded and there is no KYC; (8) Vietnam's local law.
- **Phase 2 real-money gate**: before any Stream market takes USDC or the LP vault takes outside deposits, all of (1) a written legal opinion for the jurisdiction we operate from, (2) an audit of the Predict fork, (3) eligibility controls at the level that opinion requires (possibly attestation or KYC).

Feeds [The Game-day screen](06-the-game-day-screen.md): the read-only and blocked states, the Demo badge, the settlement labels and popovers, the first-trade sheets and the About settlement page.

> **Amended 2026-12-07** by [How the screen stays live](28-how-the-screen-stays-live.md): Known risks item 5 also covers Polymarket's Terms of Use, which bar fintech companies and data distributors from using its data without written agreement. Jupiter's prices and scores come from Polymarket, so the written request to Jupiter asks whether its display OK covers that data. Polymarket's own feeds are not used.
