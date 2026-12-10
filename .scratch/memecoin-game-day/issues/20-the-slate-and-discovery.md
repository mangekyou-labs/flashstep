# The Slate and discovery

Label: wayfinder:grilling
Type: grilling
Status: resolved
Blocked by: none
Assignee: MrSufferer

## Question

How is a game day's Slate built, and how does discovery connect new markets to what a Trader follows and holds? Cover the following:

- Which leagues are on the Slate and how the list is configured.
- What a Trader can Follow (teams, leagues, Streamers, coins) and where Follows live (an offchain store keyed by pubkey, local storage, or onchain).
- How a new Trader with nothing followed or held gets a first screen.
- What discovery suggests and in what order. For example, another market of a Game they hold, their team's next match, a Game whose result moves a position they hold, a live Stream on a coin they traded.
- Which of Jupiter's markets per Game are shown (the three result markets only, as ticket 07 set, or totals and other props).
- How the screen stays readable with 10+ followed Games.

Uses the Jupiter facts in [A sports Game reachable from Solana](13-a-sports-game-reachable-from-solana.md). If a fact about Jupiter's event fields (team ids, league tags, related markets) is missing, look it up during the session rather than asking.

## Solana skills

solana-dev: frontend.md (reading positions for a pubkey, caching API data server-side under Jupiter's rate limits).

## Resolution

Resolved 2026-12-07 by grilling. Jupiter facts were probed live on that day: league = event `subcategory` slug (about 40 football leagues in 100 upcoming events), no global team id (`team.abbreviation` is unique only inside a league), about 116 markets per match with `includeAllMarkets` (3 moneyline plus spreads, totals, exact score, both teams to score, halftime), all `comboStatus: enabled`, and `GET /events/suggested/{pubkey}` exists.

- **Slate:** a server-side allowlist of Jupiter league slugs, starting with Champions League, Europa League, Premier League, La Liga, Serie A, Bundesliga, Ligue 1 and the Championship (slugs checked against the API at build time). A Game from those leagues is on the Slate only if its moneyline volume clears a floor of about $10k. Changing the list is a config edit.
- **Game day boundary:** 06:00 to 06:00 UTC. The Slate is the allowlisted Games kicking off inside it. A Game still live at the boundary stays until Full time, and a held Game stays until claimed, whatever day it belonged to.
- **Follow:** teams and leagues only. Streamers and coins are never Followed; Streams surface through discovery from live status and trading history.
- **Team registry:** our own config of Teams for the allowlisted leagues, built by a script from Jupiter's event list and fixed by hand where names clash. Each Team maps to its `(league slug, abbreviation)` pairs and name aliases, so following a Team covers league, cup and Champions League. Teams outside the registry can't be Followed; their Games still show if held.
- **Where Follows live:** local storage until a wallet connects, then an offchain store keyed by pubkey, written after a Sign-In With Solana message so Follows carry across devices. Not onchain.
- **New Trader's first screen:** no forced onboarding. The Slate's top Games by volume (live first) plus every live Stream, under a one-tap row of the allowlisted leagues and a Team search. The first Follow reshapes the screen at once.
- **Markets per Game:** the tile trades only the three result markets ([How the Game works](07-how-the-game-works.md) stands). Every football position the wallet holds through Jupiter shows on its Game, whatever its market type or league, so Exposure is complete; those can be sold and claimed in-screen but not added to. Non-football Jupiter positions are not shown. Buying other market types is not offered.
- **Discovery rail:** at most 5 suggestions, never something already held, never the same Game twice, in this order: (1) a live Stream on a coin the Trader traded or held; (2) today's Games of followed Teams and followed leagues not yet held; (3) a followed Team's next match if not today; (4) Jupiter's `/events/suggested/{pubkey}` filtered to the Slate; (5) the Slate's top Games by volume. Correlation between Games is left to [Game-day combos](24-game-day-combos.md).
- **Readability with 10+ Games:** ordered by status, not league: held and live; followed and live; held or followed and upcoming, by kickoff; Claimable, pinned until claimed; Full time with nothing to claim, collapsed to one line. Held Games get a full tile with positions; followed Games without a position get a one-line row (teams, score, minute, three prices) that expands on tap. A league chip filter sits on top.

Feeds [The Game-day screen](06-the-game-day-screen.md), which takes this ordering, the rail and the row/tile split as given. Glossary: **Slate** and **Follow** sharpened, **Team** added.
