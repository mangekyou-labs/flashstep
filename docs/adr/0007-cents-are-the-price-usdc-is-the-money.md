# Cents are the price, USDC is the money

On the Solana game day, every market trades in USDC: Games through Jupiter with USDC as the deposit mint (JupUSD is not offered), and Stream markets on classic SPL Token USDC. Nothing is staked in SOL or in a Stream's coin. Share prices and chances show in cents; every amount (ticket, max payout, balance, Exposure) shows in $, with "USDC" named at deposits and balances. The buy button shows the $ amount, never cents. This supersedes [ADR 0002](0002-cents-are-the-chance-eth-is-the-money.md) for the Solana game day.

ADR 0002 kept cents off the button because on Base the money was ETH, and a rounded chance in cents could be mistaken for the wei the wallet sent. On a USDC market a share priced at 50¢ costs exactly $0.50, so that confusion is gone and the price can be read as money. One currency also lets the Game-day screen show one balance and one Exposure across Games and Streams, which is what the startup request asks for.

## Considered Options

- Keep ETH-style separation (chance in cents, money in the native token, SOL): Traders would hold SOL against USDC-priced Games, and every position would need converting at a moving rate.
- Stake the Stream's coin: Traders would carry the coin's price risk on top of the question, and the vault would hold a different asset per Stream.
- Offer JupUSD alongside USDC on Games: two dollar tokens on one screen for no gain.

## Consequences

- SOL appears only as something to swap from (a Jupiter swap on the screen) and, on Games, as the transaction fee, because Jupiter's prediction API has no separate fee payer. Stream-market fees are paid through Kora in USDC in phase 2.
- **Phase 1 runs two currencies.** Games use real USDC on mainnet, and Stream markets use Predict's mock USDC on devnet. The screen labels them **USDC** and **Demo USDC**, tags every Stream position "Demo", and shows real and demo Exposure on separate lines, never added together. Phase 2 merges them.
