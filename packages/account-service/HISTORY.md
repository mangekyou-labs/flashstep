# Confirmed history for recaps and Streamer attribution

Set `ACCOUNT_HISTORY_FILE` on the Account service to the absolute path of a private JSON snapshot. Set `ACCOUNT_DB` to a persistent file so published anonymous recaps survive a restart. Configure `NEXT_PUBLIC_ACCOUNT_URL` on Game Day so its server can read public recap records for link previews.

The operator supplies this snapshot from a confirmed execution and settlement index. Export complete history for both collateral classes over the stated interval and atomically rename each completed export over the old file. The service rereads the snapshot on each request. Keep the file out of publicly served directories. This service doesn't run an indexer or independently verify chain data in an export.

- `from` and `through` are Unix milliseconds. The export covers every relevant wallet and market on both networks from `from` inclusive to `through` exclusive. Advertise the latest cutoff for which both networks are fully indexed. The service rejects snapshots dated in the future.
- `fills` represents executed Trader buys and sells. Export one row per actual fill with a unique, stable execution ID such as a transaction signature and instruction index. `turnover` is the integer executed collateral debit or credit in millionths of USDC. For Games, use confirmed Jupiter fills and match their owners. For Demo, use executed Predict swaps on the configured test network and match the configured Demo mint. Exclude orders that never filled, deposits, claims, liquidity, fees charged separately, and faucet transfers.
- `positions` represents positions held at authoritative market settlement, including losses and positions claimed since then. Export one row per distinct settled position with a stable settlement/position ID. `settledAt` is when the market result was published, in Unix milliseconds. For Games use Jupiter's onchain Market Result. For Demo use the resolved Predict market account. Use confirmed transaction history to reconstruct the wallet's remaining position and cost basis at settlement. `cost` and `payout` are integer millionths of the same collateral. Use the actual settlement rules, including Split payouts and Refund of cost. Include a short plain-text market or selection title.

Each record carries `wallet` and `collateral` (`game` for Games USDC or `demo` for Demo USDC). The importer validates coverage and event fields. Identical duplicates count once per collateral class. Conflicting duplicates make the snapshot unavailable.

```json
{
  "from": 1796709600000,
  "through": 1796796000000,
  "fills": [
    {
      "id": "trade-signature:2",
      "wallet": "11111111111111111111111111111111",
      "collateral": "game",
      "filledAt": 1796710000000,
      "turnover": 5000000
    }
  ],
  "positions": [
    {
      "id": "market-result:position",
      "wallet": "11111111111111111111111111111111",
      "collateral": "game",
      "title": "Arsenal to win v Chelsea",
      "outcome": "won",
      "settledAt": 1796790000000,
      "cost": 5000000,
      "payout": 8000000
    }
  ]
}
```

The Trader recap uses the previous completed window between 06:00 UTC cutoffs. Return percentages divide payout minus cost by total cost separately for Games and Demo. A share link stores only the anonymous projection of the recap and uses an opaque random ID. The social preview shows up to five rows. The visitor can see the full recap after following the link, subject to their region.

The Streamer console signs in the connected wallet to AccountService as needed to load private aggregates. Volume includes trades from each wallet's first attributed touch up to the reported history cutoff. Trader counts come from the Account store and remain available if history is missing. Volume is unavailable if history misses any part of the period before the cutoff. The recap is unavailable unless its full day is covered. Supply verified snapshot data before using either feature with live trading.
