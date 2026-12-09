#!/usr/bin/env bash
# Builds the browser Check (game-day-math as wasm) and copies it where the app serves it.
set -euo pipefail
cd "$(dirname "$0")/.."
cargo build -p game-day-check --release --target wasm32-unknown-unknown
mkdir -p ../game-day/public
cp target/wasm32-unknown-unknown/release/game_day_check.wasm ../game-day/public/check.wasm
