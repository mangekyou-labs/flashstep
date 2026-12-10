# Can a program read Jupiter's result onchain

Research for ticket 19. Date: 2026-11-20. Not legal advice.

Labels: **sourced** = stated by a first-party page or an onchain account/IDL I fetched this session; **sourced (via search)** = a search summary or third-party page; **probed** = a live keyless read-only call I ran (Jupiter API GETs, public mainnet RPC `getAccountInfo`, `getSignaturesForAddress`, `getTransaction`, `getProgramAccounts`, Polymarket Gamma GET; no signing, no orders, no keys); **inferred** = my reasoning. All fetched data was treated as untrusted. Facts about the API itself are in [research/13](13-a-sports-game-reachable-from-solana.md) and not repeated.

## Summary

- **Yes, a settled result lives in a plain onchain account.** Jupiter's prediction market is one Anchor program, `3ZZuTbwC6aJbvteyVxXUS7gtFYdf7AuXeitx6VyvjvUp` (probed: the vault account it owns is returned by `GET /vault-info`; the program is upgradeable, executable). Its IDL is published onchain and `anchor idl fetch` returns it (probed): name `prediction_market`, version 0.10.0.
- **The account is `MarketResult`**, a PDA with seeds `["market_result", market_id]` (probed: derived `7qB5WK22zRYwgNh571LRoDHWfcFs7NtVcW8wdbs9PEYV`, which equals the API's `marketResultPubkey` for a closed market). Layout (sourced from the IDL, decoded and matched against live bytes, probed): 8-byte Anchor discriminator `e474c0ea7d36458e`, `market_id` string (u32 length + 32 hex chars), `outcome` u8 (0 No, 1 Yes, 2 Split 50/50, 3 Refund), `settlement_time` i64, `claims_enabled` bool, `created_at` i64, `bump` u8; allocated 95 bytes. Owner is the Jupiter program.
- **There is no separate market-status account.** The IDL's account types are only MarketResult, Order, Position, Ticket and Vault. "Open or closed" and prices exist only in the API. The `MarketResult` account exists only once resolved; before that the API's `marketResultPubkey` is `null` (probed). So an onchain reader sees "no account yet" or "outcome set", never a live price.
- **Who writes it and when.** The only instruction that creates it is `create_market_result`, signed by an `authority` (the IDL errors name `InvalidAPIAuthority`, so it is a Jupiter-controlled key; sourced). On the one resolved market I traced (Lithuania vs Liechtenstein spread, POLY-6632108-0) the creating signer was `4kLHQTTeyPr5hqjKEgG1259XAYKHQcXF5GyRyBq4aFG9` and the account was created 2026-11-16 19:12:40Z, about 58 seconds after Polymarket's own market `closedTime` (19:11:42Z), about 14 minutes after the match's `finishedTimestamp` (18:58:09Z) (probed, n=1). So Jupiter copies Polymarket's resolution; it is a **reported result, not a Reading**, and the latency is only measured once.
- **Revision.** Inside the program the account looks immutable (inferred from the IDL): `market_result` is writable only in `create_market_result`; claim instructions take it read-only; no update, close or delete instruction exists. Creating twice should fail because the PDA already exists. But the program is upgradeable by `5myNNmEmPm3UAnJ2ggLEpnTFb9t9Gk8369wKw6n3uAKx` (probed, from ProgramData), so Jupiter can change the rules. Polymarket disputes after resolution and what Jupiter does about them were not found (unverified).
- **For Game-day combos:** a Game program of ours can settle with nobody reporting by reading `MarketResult` read-only, with the trust assumption "Jupiter's authority copies Polymarket correctly and the program stays unchanged". The hard part is deriving the address: the PDA seed `market_id` is a 32-hex string, not the API's `POLY-...` id, and I found no API field exposing it before settlement (unverified, see below).

## 1. Program and IDL

- Program id: `3ZZuTbwC6aJbvteyVxXUS7gtFYdf7AuXeitx6VyvjvUp` (probed: owner of the `/vault-info` account `BrTCoKzZoh7waCM3h2MuJKan8fX2A574gedorgPRC3HJ`, the program in every traced transaction, and the owner of the result account). Jupiter's docs name no program id on the prediction pages I read; I did not find it in first-party text (sourced: https://developers.jup.ag/docs/prediction/index.md says only "result is recorded onchain").
- Upgradeable (BPFLoaderUpgradeable, programdata `Ck9wWWkTrbeQD2B22Xo5N1zLQ7FQcxtvHnpdHmNC1dyM`, upgrade authority `5myNNmEmPm3UAnJ2ggLEpnTFb9t9Gk8369wKw6n3uAKx`; probed). Whether that authority is a multisig, I did not check.
- IDL: published onchain, fetched with `anchor idl fetch` (probed). Instructions: accept_ticket, cancel_order, claim_payout, claim_payout2, claim_refund, claim_ticket, close_lost_position, close_order, close_position, close_ticket, create_market_result, create_order, create_ticket, disable_deposits, disable_withdrawals, fill_buy_order, fill_sell_order, initialize_vault, migrate_*, refund_ticket, reject_ticket, set_vault_config, settle_ticket, withdraw, withdraw. Events include PayoutClaimed, PositionLost, OrderFilled, VaultConfigUpdated. The Jupiter docs index also lists a Forecast issuer program `2sVcg2dBSUzXkmdZ8M5cp1LbnzDrWJmr6hktkHwB8nY3` (sourced: forecast.md); that is a different, BTC-only path and I did not inspect it.
- Mainnet usage: 284,266 accounts of the MarketResult size (95 bytes) filtered on its discriminator, so the result account is the program's busiest type by count (probed, `getProgramAccounts` count only). Size alone is a filter, not proof that all are live results.

## 2. The result account (decoded)

Bytes for the traced market (probed): `e474c0ea7d36458e | 20000000 | "ae4520585f8b6f1d1b29f380fd669ba3" | 00 | a955fb6a00000000 | 01 | a855fb6a00000000 | fb | 32 zero bytes`.

| Field | Value there | Meaning (IDL docs, sourced) |
|---|---|---|
| market_id | 32 hex chars | Seed of the PDA |
| outcome | 0 | No (the spread -1.5 failed; the match ended 2-1, per Polymarket Gamma, probed) |
| settlement_time | 1794856361 | "Unix timestamp after which claims are permitted" |
| claims_enabled | true | Claims currently enabled |
| created_at | 1794856360 | Creation time |
| bump | 251 | PDA bump |

The 32 trailing zero bytes are unnamed padding (inferred). A reader should check owner == the program id, the discriminator, the data length, and re-derive the PDA from `["market_result", market_id]` against the passed key (standard checks per the solana-dev security guidance), and treat `outcome` 2 and 3 as non-win/lose cases that a combo must handle (sourced IDL).

Other facts: the Vault account has `settlementDelaySeconds` 0 today (probed via `/vault-info`), so `settlement_time` should equal creation time for now.

## 3. Writer, latency, revision

- **Writer:** `create_market_result`, accounts `authority` (signer, pays) and `market_result`, params `market_id`, `outcome`, `settlement_time`, `claims_enabled` (sourced, IDL). The traced transaction signer `4kLHQ...` also signed a batch of `close_lost_position` calls four minutes later, so it is an operational keeper key (probed).
- **Latency:** one sample, ~58 s after Polymarket's market closed (probed). Resolution on Polymarket itself follows the match end (here ~14 minutes). Unverified for disputed, abandoned, or UMA-escalated markets.
- **Revision:** see Summary. No on-program path to revise (inferred); program upgrade is the only escape hatch. Outcomes 2 (Split) and 3 (Refund) exist for voided or tied markets (sourced IDL doc strings).
- **Auto-claim:** the docs say winnings can credit without a manual claim within 24 hours (sourced: https://developers.jup.ag/docs/prediction/claim-payouts.md). Not relevant for a program that only reads the result.

## 4. Is the price onchain?

- No market price account. Prices appear only as API responses; the docs say prices are "stored as micro USD on-chain" (sourced: index.md) but no account in the IDL holds a per-market price (probed/IDL). The only prices onchain are per-order: `Order.avg_fill_price_usd`, `max_fill_price_usd`, and events `OrderFilled` (inferred from IDL), which exist only for people who traded.
- Consequence: a Game screen's live price must come from the API (or Polymarket); only the final result is readable by a program.

## 5. What this means for the map

- **Combos can settle with nobody reporting a result**, provided every leg is a Jupiter-routed Polymarket market: the Game program reads each leg's `MarketResult`. The trust is in Jupiter's authority and upgrade key, so the Game should still be labelled "settled by Polymarket via Jupiter" (as research/13 states), not a Reading market.
- **Address derivation needs the 32-hex `market_id`.** The API's `marketId` is `POLY-6632108-0` and its `conditionId` is a 0x hash; neither hash (md5, sha1, sha256, prefix or suffix of the id, the conditionId, or the first clob token id) equals the hex string (probed/computed negative tests, not exhaustive). Before settlement `marketResultPubkey` is `null`. So the Game must obtain the hex id some other way (the Position or Order accounts carry it; the order-build response may; the market-account address `marketPubkey` appears on positions per the claim doc example), or the settle step takes the `MarketResult` key from the caller and the Game verifies owner, discriminator and that its `market_id` field matches an id the Game recorded at creation. Which approach works is an open question.
- **Failure mode:** if a market is never resolved by Jupiter, no account exists and the combo cannot settle. Need a timeout path (inferred).

## Unverified

- How the 32-hex onchain `market_id` maps from the API's `POLY-...` id or its `marketPubkey`, and whether any keyless API response exposes it before the market resolves.
- Settlement latency beyond one sample, and behaviour for Polymarket disputes, voids and re-resolutions; how Jupiter treats an UMA dispute after `create_market_result` has run.
- Whether the upgrade authority `5myNN...` is a multisig or timelock; whether the program is verified or open source.
- Whether the creating `authority` is a single hardcoded key or a configurable list, and whether it is the same for all markets (one sample: `4kLH...`).
- The meaning of the 32 trailing zero bytes in the account, and whether outcome codes 2 and 3 ever occur for sports markets.
- Whether Kalshi-provider markets use the same MarketResult path (I only traced a Polymarket-routed one).
- Whether there is a separate onchain record of a market's open/closed state; none is in the IDL's account list.
- Fees or terms for reading the account: none expected (public RPC read) but Jupiter's terms for building on this data were not checked.

## Update 2026-12-07 (ticket 24)

- **Seed found for held markets (probed):** `GET /positions?ownerPubkey=` returns `marketIdHash`, a 32-hex string, on each position before settlement. `solana find-program-derived-address 3ZZuTb… string:market_result string:ae4520585f8b6f1d1b29f380fd669ba3` gives `7qB5WK22zRYwgNh571LRoDHWfcFs7NtVcW8wdbs9PEYV`, the known result account. For a live position on `POLY-7634549-1` (hash `262fb073d6e77b0523e9492bd3399989`), `["market", hash]` equals the position's `market` field `CkVzz6Mt…`, which has no account onchain (a derived id only).
- Not md5 or sha256 (truncated) of the `POLY-…` id or its numeric parts (computed negatives). `GET /markets/{id}` returns `marketIdHash: null`. A keyless unsigned `POST /orders` from an empty throwaway wallet failed with `swap_preparation_failed`, so whether an order build exposes the hash for an unheld market is still unverified.
