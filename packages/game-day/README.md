# Game Day on a local fork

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
