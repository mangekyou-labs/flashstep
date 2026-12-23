#!/usr/bin/env bash
# Dumps Predict (devnet GV1FMG…) and the Metaplex Token Metadata program into target/predict/, for the
# offline Surfpool tests in packages/crank-service. Read-only: nothing is deployed or signed.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p target/predict
solana program dump GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y target/predict/pm_amm.so --url "${DEVNET_RPC:-https://api.devnet.solana.com}"
solana program dump metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s target/predict/mpl_token_metadata.so --url "${MAINNET_RPC:-https://api.mainnet-beta.solana.com}"
# The Pyth receiver and the Wormhole program it verifies with, for the late-finalize test.
solana program dump rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ target/predict/pyth_receiver.so --url "${DEVNET_RPC:-https://api.devnet.solana.com}"
solana program dump HDwcJBJXjL9FpJ7UBsYBtaDjsBUhuLCUYoz3zr8SWWaQ target/predict/wormhole.so --url "${DEVNET_RPC:-https://api.devnet.solana.com}"
ls -l target/predict
