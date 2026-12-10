#!/bin/sh
# Renders config/kora.toml.template to a Kora config: allowed_tokens from DEMO_MINT, and the Privy check Memo program
# in allowed_programs only when ALLOW_PRIVY_MEMO is 1 or true. Usage: render-kora-config.sh <template> <output>
set -eu
template=$1
out=$2
: "${DEMO_MINT:?DEMO_MINT is required (the Demo USDC mint)}"
# A base58 address, so nothing else can end up inside the TOML.
printf '%s' "$DEMO_MINT" | grep -Eq '^[1-9A-HJ-NP-Za-km-z]{32,44}$' || { echo "DEMO_MINT must be a Solana address" >&2; exit 1; }
memo=''
case "${ALLOW_PRIVY_MEMO:-}" in
  1 | true) memo='  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",' ;;
esac
sed -e "s|@DEMO_MINT@|$DEMO_MINT|" -e "s|^@MEMO_PROGRAM@|$memo|" "$template" >"$out"
