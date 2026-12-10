# 09: Follows and the discovery rail

**Source:** [the spec](../../memecoin-game-day/spec.md).

**Blocked by:** 04, 08

**Status:** resolved

**Assignee:** MrSufferer

**What to build:** the screen shaped by what the Trader follows. A signed-out Trader Follows Teams (from the registry, covering every competition the Team plays) and leagues, kept in local storage. A new Trader's first screen shows the Slate's top Games by volume (live first) and every live Stream under a league row and a Team search; the first Follow reshapes it. Games are ordered by status (held and live; followed and live; held or followed and upcoming by kickoff; Claimable pinned; Finished collapsed), held Games as full tiles, followed ones as one-line rows that expand. The rail on Positions shows at most 5 suggestions in the spec's fixed order.

- [ ] Screen-model tests cover the ordering, the tile/row split and every rail rule (never held, never the same Game twice, the five sources in order)
- [ ] Following a Team shows its league, cup and Champions League Games
- [ ] Streamers and coins can't be Followed
- [ ] After a third Follow one dismissible "Sign in to keep your Follows on every device" line shows, blocking nothing
- [ ] Jupiter's suggested events are fetched through the Slate service and filtered to the Slate

## Resolution

Merged to Flashstep `integration/solana-game-day` at d0012d3.

**Built:**
- Follows kept in local storage, Team search and the league row.
- The new Trader first screen.
- The Games tab, with Games ordered by status and shown as tiles or rows.
- The five-source rail, and a dismissible "Sign in to keep your Follows on every device" line (`ScreenView.followNudge`).
- Slate service `GET /suggested/<pubkey>`: cached 60 s per wallet, filtered to Slate Games, `[]` on failure.
- The EFL Cup and Copa del Rey added to the Slate allowlist, with `teams.json` regenerated (170 teams). Jupiter has no FA Cup slug.

**Criteria:** four are done and one is partial.
- The screen-model tests cover the ordering, the tile/row split and every rail rule.
- Following a Team shows its league, cup and Champions League Games.
- Streamers and coins can't be Followed; refusing shows a toast.
- The third Follow shows the sign-in line and blocks nothing.
- **Partial:** suggested events aren't wired in the live app because there's no wallet pubkey yet, so `snapshot.suggested` is `[]`. Ticket 10 (sign-in) should pass the pubkey to `fetchSuggested`.

"Claimable pinned" is read as its own always-open section after Later today; NOTES.md documents this reading.

**Tests:** `yarn game-day:test` (103) and `slate:test` (25) pass, with type checks clean.
