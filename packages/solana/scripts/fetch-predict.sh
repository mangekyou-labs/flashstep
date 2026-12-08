#!/usr/bin/env bash
# Dumps Predict (devnet GV1FMG…) and the Metaplex Token Metadata program into target/predict/, for the
# offline Surfpool test in packages/crank-service. Read-only: nothing is deployed or signed.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p target/predict
solana program dump GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y target/predict/pm_amm.so --url "${DEVNET_RPC:-https://api.devnet.solana.com}"
solana program dump metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s target/predict/mpl_token_metadata.so --url "${MAINNET_RPC:-https://api.mainnet-beta.solana.com}"
ls -l target/predict
