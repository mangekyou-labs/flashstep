# Greenlight

One onchain prediction market. People buy and sell Yes and No shares. Public pages show the chance in cents and the money in ETH.

## Language

**Market**:
The one question and its Yes and No shares.
_Avoid_: book, listing

**Share**:
The unit a person holds and types, in token units.
_Avoid_: wei

**Sold shares**:
Shares that have left the market, including the opening lock.

**Reserve**:
Outcome shares the market still holds.
_Avoid_: supply

**Lock**:
Shares given to the liquidity provider at deployment to set the opening chance. That address cannot transfer, sell, or redeem them.
_Avoid_: stake

**Chance**:
The sold-share probability. The Yes chance is the Yes shares sold divided by all shares sold.
_Avoid_: odds, price

**Cents**:
The Yes chance rounded half away from zero to a whole number of cents of the payout. No cents are 100 minus Yes cents.
_Avoid_: a percent sign on the board

**Quote**:
The ETH charged or paid for a chosen share size.
_Avoid_: price, when chance is meant

**Payout**:
The ETH one winning share redeems for.
_Avoid_: prize

**Max payout**:
The share size times the payout. What a buy returns if that side wins.
_Avoid_: quote

**Mark**:
While the market is open, shares times the unrounded chance times the payout. A reading, not a fill.
_Avoid_: quote, fill

**Collateral**:
ETH backing redemptions.
_Avoid_: pool, trade cash

**Trade cash**:
ETH taken in on buys and not yet paid out on sells. The trading fee stays inside this balance. It is not itself the fee.
_Avoid_: trading revenue, fees

**Open**:
The oracle has not reported.
_Avoid_: live, active

**Closed**:
The oracle has reported a winner. Trading is finished.
_Avoid_: reported, resolved

**Resolved**:
The liquidity provider has withdrawn the pool. Shown only on the crew liquidity page, and only when that withdrawal is known.
_Avoid_: closed, reported

**Winner**:
The outcome the oracle reported.
_Avoid_: resolution

**Liquidity provider**:
The address that seeds the market, changes the reserves, and withdraws the pool.
_Avoid_: market maker

**Oracle**:
The address that may report the winner.

**Crew**:
The oracle and liquidity-provider tools. They sit outside the main nav.
_Avoid_: admin

## Budgeted forecast

Terms settled by the budgeted-forecast map. They do not change the Greenlight terms above.

**Invalid**:
A published result: the resolver applied the question's invalid-result rule to the named source. It has no shares and no price.
_Avoid_: void, cancelled, N/A

**Awaiting result**:
The observation window has ended and trading has stopped, but the resolver has not yet published a result.
_Avoid_: closed, pending

**Depth**:
The ETH a trade must spend at the open to move the probability five points, stated for each direction.
_Avoid_: liquidity, TVL

**Unpublished**:
The deadline has passed and the resolver has published no result.
_Avoid_: invalid, expired

**Withdrawn**:
The forecast buyer took the forecast down before anyone traded and got the subsidy and resolution cost back. No question was tested.
_Avoid_: cancelled, invalid, void

**Interested party**:
A person or team whose actions can change the result, or who already knows it, such as a lab whose staff set the release date the question asks about.
_Avoid_: insider, influencer

**Remainder**:
What the forecast buyer receives when a result is published: the subsidy plus trade cash, minus what holders can claim. It may exceed the subsidy.
_Avoid_: refund, unspent subsidy, profit

## Buyer and wedge

Terms settled by the buyer-and-wedge map.

**Forecast buyer**:
A funder that already pays for forecasts on its own questions and would buy one produced by a market.
_Avoid_: sponsor, customer

## Group markets

Terms settled by the group-markets map.

**Group market**:
A question created by a member of one chat group, staked on and resolved by that group's members.
_Avoid_: private market, friend bet

**Points**:
What members stake in a group market. They have no value outside the app: they cannot be bought, cashed out, traded or exchanged for prizes.
_Avoid_: tokens, coins, credits

**Pot**:
All the points staked on one group market. When the market settles, the members who backed the winning outcome split it in proportion to their stakes.
_Avoid_: pool, collateral, liquidity

**Outcome**:
One of the 2 to 6 named answers a group market offers. Yes and No are the default pair.
_Avoid_: side, option

**Unmatched**:
A group market where, when staking stopped, fewer than two outcomes held any stake. Every stake is returned and no result is needed.
_Avoid_: void, cancelled, one-sided

**Cutoff**:
The moment staking stops on a group market. The creator sets it when posting, and may bring it forward but never push it back. After the Cutoff, the market is Awaiting result.
_Avoid_: close, lock, deadline

**Proposed result**:
The Outcome, or Invalid, that the creator (or, if the creator is late, a staker) says a group market ended with. It stands unless a staker disputes it during the challenge window.
_Avoid_: report, resolution, answer

**Challenge window**:
The fixed time after a proposed result during which any staker may dispute it.
_Avoid_: dispute period, liveness

**Dispute**:
A staker's objection to a proposed result. It sends the market to a group vote, where an Outcome or Invalid needs two thirds of the votes cast; otherwise the market ends Invalid.
_Avoid_: challenge, appeal

## Creator feed markets

Terms settled by the creator-feed-markets map. **Pot**, **Cutoff** and **Unmatched** carry over from group markets, but the pot here is ETH, not points.

**Creator**:
The person who opens a feed market and earns its creator fee. The creator never reports the result.
_Avoid_: liquidity provider, host, owner

**Opening stake**:
ETH the creator stakes on both sides at a split they choose, when they open the market. It is settled like any other stake.
_Avoid_: seed, liquidity

**Creator fee**:
The cut of the pot paid to the creator when a market settles with a winner. Nothing is paid on a refund.
_Avoid_: trading fee, revenue

**Window**:
The time between the start reading and the end reading. Staking has stopped for the whole window.
_Avoid_: period

**Reading**:
A feed price the market stores at a pinned time: the start reading at the Cutoff, the end reading when the window ends.
_Avoid_: snapshot, oracle answer

**Tie**:
The end reading equals the start reading, or the threshold. Every stake is refunded.
_Avoid_: draw, push

**Expired**:
Nobody settled the market within 24 hours of the window's end. Anyone may then refund every stake.
_Avoid_: void, invalid, unpublished

**Taken market**:
A market where someone other than its creator staked. The opening stake alone never makes a market taken.
_Avoid_: matched, active

## Paid fast rounds

Terms settled by the paid-fast-rounds map. **Window**, **Reading** and **Tie** carry over from creator feed markets. **Pot** and **Unmatched** carry over from group markets for threshold Rounds, with real money instead of points, and **Opening stake** from creator feed markets, put up by the payer instead of a creator.

**Round**:
One automatic market in a back-to-back series: a trading phase of 5 to 30 seconds, then a Window of 1 to 30 seconds, both set by the payer. Nobody opens it; Rounds overlap, so one trades while the last one's Window runs.
_Avoid_: market, game, creator market

**Payer**:
The business that pays the developer for the product. A payer is never a bettor.
_Avoid_: customer, buyer, sponsor

**Operator**:
The business that runs the Rounds and holds the players' stakes, with or without a gambling licence. In a white-label Campaign the payer is the operator; the developer never is.
_Avoid_: house, platform, partner

**Paid commitment**:
Money or a signed promise of money from a payer before building: a pilot fee, a deposit or a signed LOI.
_Avoid_: interest, traction, lead

**Player**:
A person who buys and sells Yes and No shares in a Round with real money, in the stake token the payer picked.
_Avoid_: bettor, user, staker

**Campaign**:
A run of back-to-back Rounds on tokens the payer picks, for a fixed time (about 7 days). The unit the payer pays for.
_Avoid_: season, tournament, event

**Paid commitment**:
Money a payer hands over for a Campaign, at least a non-refundable deposit, or a signed letter that names a price and a start date. A promise without either is interest, not a commitment.
_Avoid_: deal, yes, LOI (when unpriced)

**Stake cap**:
The most one player may stake in one Round, set by the payer below what it costs to move the pool price over the Window.
_Avoid_: limit, max bet

## Solana game day

Terms settled by the Solana game day map (`.scratch/memecoin-game-day`, rerouted from memecoin game day on 2026-11-20). **Reading** carries over from paid fast rounds. **Window** and **Cutoff** are redefined below for Stream markets. **Tie** and **Expired** keep their meaning, but a Stream market that hits either ends in a **Split** rather than refunding stakes. **Unmatched** does not apply, because an AMM always has a counterparty. There is no **Payer** and no **Opening stake** here: the Trader is the user and pays. **Pot**, **Pot cap** and **Withdrawal** no longer apply to Stream markets, which trade on an AMM backed by the LP vault.

**Trader**:
A person holding positions in Games and Stream markets, watching them on the Game-day screen. Known by one Solana wallet, however they signed in. Trades real money on Games; in phase 1, Stream markets trade Demo USDC.
_Avoid_: player, bettor, fan, user

**Slate**:
The Games offered on one game day: the football matches kicking off that day in the leagues we list, with enough trading to give a fair price.
_Avoid_: fixture list, card, schedule

**Team**:
A football club or national side as a Trader knows it, the same Team in every competition it plays in.
_Avoid_: club, side, participant

**Game**:
A football match on the day's Slate. It is traded on an existing market and settled by that market, not by Readings.
_Avoid_: match, event, fixture

**Follow**:
A Trader marking a Team or league as theirs, so its Games show on their Game-day screen and shape what is suggested to them. Streamers and coins are never Followed.
_Avoid_: favourite, subscribe, watchlist

**Stream**:
A live broadcast about one memecoin, on any platform.
_Avoid_: livestream, show, session

**Streamer**:
The person running a Stream, proven to control it before any market opens on it. Opens Stream markets from Templates and picks when, never which side; never funds them, never reports their result. May be the coin's creator or hold it, and may trade like any Trader; the screen shows what their known wallets hold.
_Avoid_: host, creator, dev

**Operator** (Solana game day):
The person who runs Flashstep's own services, such as the Crank and the Streamer service, and prepares each game day. Not the business that runs Rounds in paid fast rounds.
_Avoid_: admin, Streamer, house

**Synthetic Streamer**:
The operator's labelled stand-in for a Stream, one for each coin, used only in a Devnet rehearsal. It is not a Streamer: it has no broadcast, wallet or URL, is never verified, and proves nothing about control of a Stream.
_Avoid_: test Streamer, fake Stream, demo Streamer

**Rehearsal market**:
An Up or down market the operator opens through a synthetic Streamer. It trades and settles like a Stream market, but its name on chain and every screen that shows it say it is a rehearsal.
_Avoid_: test market, synthetic market (in prose for Traders), Demo market

**Template**:
One of the fixed question shapes a Streamer may open, each about the Stream's coin and settled from Readings.
_Avoid_: market type, preset

**Stream market**:
A market a Streamer opens from a Template during a Stream, priced by the AMM, backed by the LP vault and settled from Readings of the coin with nobody reporting.
_Avoid_: Round (nobody opens a Round), creator market

**Game-day screen**:
One live screen showing all of a Trader's open positions across Games and Streams, with their Exposure. The product; a single market's page is a drill-down from it.
_Avoid_: dashboard, portfolio, Round page

**Exposure**:
What a Trader stands to win or lose across their open positions: what they would get by selling now, and the most they can win or lose if every market settles against or for them.
_Avoid_: risk, PnL, portfolio value

**Liquidity provider**:
A person who deposits USDC into the LP vault and earns a share of the fees for taking the other side of Stream-market trades. Gets in or out only when a game day settles up.
_Avoid_: LP (in prose for Traders), market maker, backer, seeder

**Game day**:
One day's Slate and Streams. At its end the LP vault stops backing new Stream markets, waits for every open one to settle, then lets Liquidity providers in and out at what the vault then holds.
_Avoid_: epoch (in prose for Traders), session, round

**LP vault**:
The shared pool of Liquidity providers' USDC that funds the AMM of every live Stream market.
_Avoid_: pool (that is the coin's venue), treasury, house

**Liquidity cap**:
The most liquidity the LP vault may put behind one Stream market, fixed when it opens. It is sized so that what the market can pay out stays below the cost of moving the Reading by the distance the question needs. A market too small to give a fair price under its cap isn't offered.
_Avoid_: Pot cap (retired), stake cap, limit, max bet

**Sample**:
One price of a Stream's coin, read from the coin's own pool at one slot and kept by the market. On Solana a Reading is the median of the Samples in its lookback; too few Samples and the market ends in a Split.
_Avoid_: snapshot, observation, tick

**Window** (Stream markets):
The time a Stream market is open for trading: from the moment its opening Reading (the start Reading, for Up or down) is fixed until the Cutoff.
_Avoid_: period, round

**Cutoff** (Stream markets):
The moment trading stops on a Stream market: when the end Reading's lookback begins. Nobody can move it.
_Avoid_: close, lock, deadline

**Crank**:
Our service that records Samples for Stream markets. Until settlement moves inside the program, it also opens Stream markets and reports their result. Once it does, the Crank can delay a market but never decide one.
_Avoid_: keeper, bot, oracle, reporter

**Split**:
How a Stream market ends when no side can be called: a Tie, too few Samples, or nobody settling it within 24 hours (Expired). Every share, whichever side, pays half a dollar. A Game can end the same way.
_Avoid_: refund, void, push

**Pair redemption**:
Turning 1 YES and 1 NO of the same Stream market back into $1. Offered once a market has ended without a result; shares without a match stay with the Trader. Not the mirrored pair of markets that Above a market cap opens as.
_Avoid_: merge, refund, claim

**Up or down**:
A Template asking whether the Stream's coin is higher at the end Reading than at the start Reading.
_Avoid_: updown, higher/lower

**Above a market cap**:
A Template asking whether the Stream's coin is above a set market cap at a set time. The threshold is picked from fixed steps away from the market cap when the market opens.
_Avoid_: threshold market, price target
