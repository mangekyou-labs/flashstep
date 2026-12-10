# The LP vault

Label: wayfinder:grilling
Type: grilling
Status: resolved
Blocked by: 16, 17, 25
Assignee: MrSufferer

## Question

**Phase 2, after the grant.** The grant demo runs on Predict as it is, which has no LP vault: Liquidity providers deposit into each market and earn none of the fee ([Use Predict or build our own pm-AMM](25-use-predict-or-build-our-own-pm-amm.md)). This ticket designs the vault for our fork.

How does the LP vault work? Cover the following:

- Who may deposit: anyone, the product's treasury, or the Streamer.
- How deposits are accounted: vault shares, and how shares are valued while markets are open.
- How the vault allocates liquidity to each new Stream market: a seed V₀ between the $50 minimum and the market's Liquidity cap ([How Stream markets trade on the pm-AMM](17-how-stream-markets-trade-on-the-pm-amm.md)), and what it does when the vault is full or empty.
- How the vault takes back a market's released liquidity and settled shares (YES+NO released as L shrinks, 50¢ per share on a Split).
- What Liquidity providers earn and how that is made attractive: fee share, liquidity released as the pm-AMM's L shrinks, any first-loss seed or incentive from the product, and whether part of the fee goes to the Streamer or the product.
- When Liquidity providers may withdraw (queued until open markets settle, or a fee).
- What limits the vault's total risk across simultaneous markets on one coin or Stream.
- How the Game-day screen shows a Liquidity provider's position next to a Trader's.

## Solana skills

solana-dev: programs/design-patterns.md (vault and share accounting PDAs, one vault funding many markets), tokens.md (share token versus internal accounting), security.md (share inflation, withdrawal ordering, payouts never exceeding the vault).

## Resolution

Decided with the user on 2026-12-05 by grilling. All of this is **phase 2** (our Predict fork). Phase 1 has no vault ([Use Predict or build our own pm-AMM](25-use-predict-or-build-our-own-pm-amm.md)).

**Who may deposit.** The vault is built permissionless, but a deposit allowlist starts out holding only the product's treasury. Public deposits open only once [Legal posture and eligibility](22-legal-posture-and-eligibility.md) clears them. The Streamer has no special role. Once deposits are open they may deposit like anyone else, but only into the shared vault, never behind their own Stream's markets. The allowlist and the TVL cap are admin parameters held by the Squads 2-of-3 from [Running the crank](14-running-the-crank.md).

**Shares and game-day epochs.** Vault shares are an SPL token (classic SPL Token) minted and burned by the vault PDA. Deposits and withdrawals are *queued* and execute only at the end of a game day:
- At the end of the game day the vault stops seeding new markets and waits for every open market to settle. That takes at most about 2h plus resolution. If the Crank dies, the permissionless Expired Split 24h after the end Reading bounds the wait at about 26h.
- With nothing open, NAV is plain USDC. A permissionless `roll_epoch`, which fails while any market is open, executes the queued deposits and withdrawals at that exact NAV.
- Nothing is marked onchain, so share inflation and manipulation of the mark don't arise. The cost is that a Liquidity provider waits up to about a day to get in or out. There is no withdrawal fee.

**Seeding a market.** Opening a market takes V₀ from the vault inside the program:
V₀ = min(Liquidity cap, 2% of epoch NAV, the coin's remaining headroom).
If V₀ < $50, the Template is greyed out ("Not enough liquidity"). An empty vault means nothing opens. Money the vault can't place sits idle. A TVL cap, starting low and raised as measured turnover grows, keeps idle money from diluting the fee yield.

**Getting liquidity back.** A permissionless `harvest` merges the YES+NO pairs released as L shrinks into USDC and returns them to the vault's idle balance, so they can seed another market the same day. The Crank calls it as a convenience. `settle` redeems any one-sided leftover in the same transaction ($1 / $0, 50¢ on a Split) and closes the vault's position, so correctness never depends on `harvest`.

**Risk limit per coin.** The total V₀ across all open markets on one coin stays within one Liquidity cap, computed with the smallest d among them. The limit is per coin, not per Stream, because two Streams on one coin share its pool and the cost of moving its Reading. Together with the 2%-of-NAV limit per market, that bounds the vault's worst loss.

**What Liquidity providers earn.** The 5% fee splits **80% to the vault and 20% to the product**. [The money](09-the-money.md) decides whether the Streamer gets paid out of the product's 20%. The vault's 80% raises break-even from about 5× pool turnover to about 6.25×. There is no first-loss tranche, since research 16 found none in shipped designs. The treasury's own deposit is the launch seed. Any extra incentive is a reward stream paid from the product's share, Polymarket-style.

**On the Game-day screen.** A Liquidity provider's position gets its own **Liquidity card**, next to the Trader's positions but **outside Exposure**. It shows shares, the value at the last epoch, an estimated value now (an off-chain mark, labelled as an estimate), fees earned today, the amount at risk today (their share of deployed V₀), and any queued deposit or withdrawal ("executes after today's markets settle").

Properties to re-prove in Rust:
- shares mint and burn only in `roll_epoch` with no market open;
- V₀ never exceeds min(Liquidity cap, 2% NAV, per-coin headroom);
- `settle` returns the vault's whole position;
- payouts and withdrawals never exceed the vault's USDC;
- only allowlisted keys deposit while the allowlist is on.
