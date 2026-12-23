# Game Day

## Phase 1 Predict Stream sponsorship

Set `NEXT_PUBLIC_DEVNET_RPC` for browser reads, simulation, and confirmation, `NEXT_PUBLIC_STREAM_TRUSTED_DEVNET_RPC` for submission, and `NEXT_PUBLIC_DEMO_MINT` to the Demo USDC mint the public Predict faucet pays, `8m8VRDdvuxE4MQZBX8RqKMpuwqBYTQiME7n85Mw73j6A`. Set `NEXT_PUBLIC_PREDICT_URL=https://pm-amm.xyz` for the faucet. Live Predict stays off when the mint is missing or not a valid address. The earlier Predict mint `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` still works if you set it instead, and the Crank's `PREDICT_COLLATERAL_MINT` must be the same value. Markets whose collateral differs from the configured mint are refused. Set `NEXT_PUBLIC_KORA_RPC` to the browser-accessible HTTPS URL of the devnet sponsorship gateway described below.

The app simulates each Predict v0 buy, sell, claim, and pair redemption with a distinct fee payer. That payer also funds missing Trader token accounts. A devnet Wallet Standard wallet signs the simulated message, Kora adds the payer signature, and the app verifies both signatures and submits through the trusted RPC. The app uses the same signed wire on resend while its blockhash is valid. Missing or failed sponsorship prevents submission.

### Sponsorship gateway

Provision an authorization gateway that exposes Kora's `getPayerSigner` and sign-only `signTransaction` methods with CORS scoped to the Game Day browser origin, and answers `getClaimTerms`, which says how much rent a claim gives back. Keep the funded Kora instance, its API credentials, and payer keys private. Use the `signer_key` supplied by the client to pin the payer returned at discovery. Keep automatic transaction edits disabled.

Authenticate eligible requests (the browser sends the signed-in user's Privy identity token as a bearer token on every gateway call, and the gateway checks it offline against Privy's public verification key and requires the Trader to be the user's linked embedded Solana wallet) and verify the Trader's signature, the current Stream market and authority, the exact allowed Predict buy, sell, claim, or pair redemption instruction, and the canonical Trader-owned ATA addresses and rent payer. Enforce the supported instruction order, bounded compute budget, exactly two signers, no lookup tables, and per-wallet and demo-wide limits. Stock Kora's program allowlist and System account-creation policy require this additional gate. The `/dev/privy-check` rehearsal also uses `NEXT_PUBLIC_KORA_RPC` and needs its own narrowly scoped Memo allowance if enabled. [Kora operator configuration](https://solana.com/developers/docs/tools/kora/operators/configuration)

Use free pricing with a funded devnet fee payer and set `max_signatures = 2`. Disable durable nonces and paid tokens. Keep the Demo USDC mint in `allowed_tokens`. Allow Predict `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`, Compute Budget, Associated Token, legacy SPL Token, and System. In `[validation.fee_payer_policy.system]`, enable `allow_create_account` for ATA rent CPIs and keep `allow_assign`, `allow_transfer`, and `allow_allocate` false. Leave other fee-payer privileges disabled. Bound `max_allowed_lamports` for up to three standard ATAs and the expected network fee. The gateway should also enforce an aggregate transaction budget because Kora checks payer outflow and network fees separately. [Kora v2.0.5 validator](https://github.com/solana-foundation/kora/blob/cebb90463d787a210fefb71197e8d6a3dffada41/crates/lib/src/validator/transaction_validator.rs)

### Faucet and rehearsal

The existing Predict faucet accepts a wallet and role. Predict's mint service signs, pays for the transaction and ATA, and can include a SOL drip under its operator configuration. On 2026-12-10 the `pm-amm.xyz` faucet paid the ATA and sent no SOL drip. Kora sponsorship for faucet transactions requires an upstream API change. For a zero-SOL rehearsal, arrange for the operator to disable the drip. Record the wallet's confirmed balance before and after the faucet, buy, sell, and claim. Record the hosted Stream signatures and verify the Kora fee payer. [Predict faucet](https://github.com/sparkfun-labs/pm-amm/blob/d5b407b6dbb83272e7dcd5b767270d5fd64786f1/app/src/app/api/faucet/route.ts#L127-L224)

Predict closes both outcome token accounts on claim and credits their SOL rent to the Trader. The claim then sends back the part the sponsor paid, in the same transaction ([how](../kora-gateway/README.md#rent-a-claim-gives-back)), so a Trader who starts at zero SOL ends at zero. The claim fee is still sponsored. If a market is past its end pin and still unresolved, a Trader who holds both sides gets **Redeem pairs** instead, sponsored the same way: 1 YES + 1 NO pays $1, and what is left of the larger side stays in their account. [Predict claim instruction](https://github.com/sparkfun-labs/pm-amm/blob/d5b407b6dbb83272e7dcd5b767270d5fd64786f1/anchor/programs/pm_amm/src/instructions/claim_winnings.rs#L130-L159)

`yarn crank:test-surfpool` uses the real Predict bytecode on a disposable offline validator and local co-signers. Fetch the program binaries with `packages/solana/scripts/fetch-predict.sh` if needed.

## Game Day on a local fork

`?scene=fork` is a read-only preview. `?scene=fork-local` buys, sells, and claims test Stream shares on a loopback validator using disposable Trader and sponsor keys. The sponsor pays SOL fees and advances outcome account rent. Each transaction reimburses the sponsor $0.01 in test USDC. The development route checks the validator's genesis hash and rejects public clusters.

Build `predict_fork.so` from `packages/solana`, then export a fresh, five-minute market and start an empty local ledger in the same shell.

```sh
cd packages/solana
NO_DNA=1 anchor build --program-name predict_fork --ignore-keys --arch v0
export FORK_LOCAL_BOOTSTRAP_DIR=$(mktemp -d)
cargo test -p predict-fork --test local_screen export_local_screen -- --ignored
solana-test-validator --bind-address 127.0.0.1 \
  --ledger "$FORK_LOCAL_BOOTSTRAP_DIR/ledger" \
  --upgradeable-program NAPdmzere4epmLakZ3YvRtxwpPdGdfvnxxEEJxpbaBs target/deploy/predict_fork.so none \
  --account-dir "$FORK_LOCAL_BOOTSTRAP_DIR/accounts"
```

From the repository root in a second shell, replace `<bootstrap directory>` with the directory from the first shell.

```sh
source '<bootstrap directory>/local.env'
export FORK_LOCAL_RPC=http://127.0.0.1:8899
export FORK_LOCAL_GENESIS=$(solana genesis-hash --url "$FORK_LOCAL_RPC")
yarn workspace @flashstep/game-day dev --hostname 127.0.0.1
```

Open `http://127.0.0.1:3100/?scene=fork-local`. The bootstrap seeds a Vault share balance and a queued deposit in addition to the Stream. The Liquidity card reads Vault accounts on the validator. Its estimate values outstanding market principal at cost. Fees today require indexed fee sweeps. Position cost history is unavailable in this setup.

To try a claim, run the export with `FORK_LOCAL_BOOTSTRAP_SETTLED=1` in a fresh bootstrap directory and start a fresh validator ledger. That fixture uses two synthetic Readings to settle a market with a winning Trader position.

Hosted Kora still needs its USDC payment and sponsorship policy configured and tested with the fork transaction. The real-money launch remains gated on counsel's opinion, audit and approved eligibility.
