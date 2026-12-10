# Live chain data

Set `SLATE_JUPITER_WS` to a mainnet Solana RPC WebSocket URL. Set `SLATE_PREDICT_WS`, `SLATE_PREDICT_PROGRAM`, `SLATE_READINGS_WS`, and `SLATE_READINGS_PROGRAM` for the clusters that host Predict and Readings. Use server credentials for these URLs. Slate runs one confirmed subscription for each program and sends chain notifications on its existing `/stream` endpoint. Wallet addresses in the stream query select public Position updates by owner.

For browser recovery, configure `NEXT_PUBLIC_MAINNET_RPC`, `NEXT_PUBLIC_DEVNET_RPC`, `NEXT_PUBLIC_PREDICT_PROGRAM`, and `NEXT_PUBLIC_READINGS_PROGRAM` with the corresponding programs and browser-restricted RPC URLs. The browser derives WebSocket URLs from its RPC URLs by default. Set `NEXT_PUBLIC_MAINNET_WS`, `NEXT_PUBLIC_DEVNET_WS`, `NEXT_PUBLIC_PREDICT_WS`, `NEXT_PUBLIC_READINGS_WS`, or `NEXT_PUBLIC_READINGS_RPC` when an endpoint differs. Set `NEXT_PUBLIC_STREAMER_URL` for the Stream catalog. The browser uses Solana HTTP to seed account state on startup and to catch up after an interruption.

## LaserStream decision

Keep standard WebSockets for now. The local test sends simulated confirmed Market, Reading and Position notifications through Slate to 1,000 SSE clients and checks delivery within 400 ms. The test records equal Jupiter API usage with 10 and 1,000 connected watchers and zero additional Jupiter calls from notification delivery. The browser still fetches personalized suggestions and existing Position metadata on wallet sign-in, and refreshes Position metadata after an explicit trade or claim.

The load test starts at Slate's upstream callback. Measure notification delay and reconnect gaps with the configured production RPC provider before using the local result as an end-to-end freshness guarantee. Revisit LaserStream if provider delay or replay requirements exceed what WebSockets and HTTP catch-up can cover.

Live Phase 1 Stream trading also requires `NEXT_PUBLIC_STREAM_TRUSTED_DEVNET_RPC` and `NEXT_PUBLIC_KORA_RPC`. Set `NEXT_PUBLIC_DEMO_MINT` to the Predict devnet Demo USDC mint. The sponsor pays transaction fees and token-account rent. The app checks both signatures against the simulated transaction and submits through the trusted endpoint. [Game Day sponsorship setup](../game-day/README.md#phase-1-predict-stream-sponsorship)

Point `NEXT_PUBLIC_READINGS_RPC` at the cluster hosting the Readings program. To make Check available for new live reports, set `READINGS_RETAIN_SAMPLE_LOGS=1` on both Crank hosts. Logs already closed on-chain cannot be reread. The Streamer service reads the Crank's shared `PAIR_DIR`, `STREAM_SPLITS_DIR` and `TOPUP_DIR` for report metadata.

Hosted Phase 1 mirrored pairs use operator-provided venue history. Set `PAIR_INPUTS_DIR` on both Crank hosts and supply a JSON file named `<mint>-<opening Unix second>.json`. Include `mint`, `venue` (the canonical bonding-curve or PumpSwap address), `pinnedAt`, `currentBuyPath: true` after checking the mint's launch path, and `priceHistory` (ascending `[unixSeconds, price]` points spanning exactly the preceding hour with gaps up to five minutes). The keeper reads the canonical venue's quote reserve and validates its account data through confirmed mainnet RPC near the opening pin. Provide the history before the opening pass. Missing history or an ineligible venue leaves the pair unavailable.
