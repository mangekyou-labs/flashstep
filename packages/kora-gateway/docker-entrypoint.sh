#!/bin/sh
# Starts Kora on the loopback interface of the container, then the gateway on $PORT. Only the gateway port is published.
set -eu
: "${KORA_PRIVATE_KEY:?KORA_PRIVATE_KEY is required}"
: "${KORA_API_KEY:?KORA_API_KEY is required}"
: "${RPC_URL:?RPC_URL is required (the Devnet RPC Kora signs against)}"
: "${DEMO_MINT:?DEMO_MINT is required (the Demo USDC mint)}"
cd "$(dirname "$0")"

# kora.toml is rendered from the template so allowed_tokens (DEMO_MINT) and the Memo allowance (ALLOW_PRIVY_MEMO) follow the gateway's own settings.
config_dir=$(mktemp -d)
./render-kora-config.sh config/kora.toml.template "$config_dir/kora.toml"

kora --config "$config_dir/kora.toml" rpc start --signers-config config/signers.toml --port 8080 &
kora_pid=$!
trap 'kill "$kora_pid" 2>/dev/null' EXIT INT TERM

# Wait for Kora's liveness before taking traffic.
i=0
until node -e 'fetch("http://127.0.0.1:8080/liveness").then(r=>process.exit(r.ok?0:1),()=>process.exit(1))'; do
  i=$((i + 1))
  [ "$i" -lt 60 ] || { echo "Kora did not become live" >&2; exit 1; }
  kill -0 "$kora_pid" 2>/dev/null || { echo "Kora exited" >&2; exit 1; }
  sleep 1
done

exec node src/main.ts
