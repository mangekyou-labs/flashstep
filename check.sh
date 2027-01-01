#!/usr/bin/env bash
# Every check in one place. Run with `just check` or `./check.sh`.
#   ./check.sh --fork   also runs the tests that need a live mainnet RPC
#
# Steps in a lane run in order; lanes run in parallel. Every step runs even if
# another fails. Exits 1 if any step failed. Steps that can't run here are
# listed as SKIPPED, so read the summary before calling a build verified.
# To add a suite, put another `step` line in the lane that suits it.
root=$(cd "$(dirname "$0")" && pwd) || exit 1
cd "$root" || exit 1
fork=0
[ "${1:-}" = "--fork" ] && fork=1

logs=$(mktemp -d) || exit 1
trap 'rm -rf "$logs"' EXIT

step() { # step <name> <command...>
  local name=$1 log start=$SECONDS
  shift
  log=$(mktemp "$logs/log.XXXXXX")
  if "$@" >"$log" 2>&1; then
    printf 'ok       %4ss  %s\n' $((SECONDS - start)) "$name" | tee -a "$logs/summary"
  else
    printf 'FAILED   %4ss  %s\n' $((SECONDS - start)) "$name" | tee -a "$logs/summary"
    { printf '\n== FAILED: %s\n' "$name"; tail -n 150 "$log"; } >"$log.failed"
  fi
}
skip() { # skip <name> <reason>
  printf 'SKIPPED         %s: %s\n' "$1" "$2" | tee -a "$logs/summary"
}

# The programs need Anchor 1.2.2, which may not be the `anchor` on PATH.
anchor=anchor
[ -x "$HOME/.avm/bin/anchor-1.2.2" ] && anchor="$HOME/.avm/bin/anchor-1.2.2"
export NO_DNA=1

# Subshells, so the `cd` does not leak into the rest of the lane.
programs() (cd packages/solana && "$anchor" test)
readings_fork() (cd packages/solana && node --test tests/fork/readings.fork.test.mjs)

solana_lane() {
  step "Solana programs and math (Anchor, LiteSVM, proptest)" programs
  if [ -f packages/solana/target/predict/pm_amm.so ]; then
    step "Crank against Surfpool" yarn crank:test-surfpool
  else
    skip "Crank against Surfpool" "run packages/solana/scripts/fetch-predict.sh once"
  fi
  if [ $fork = 1 ]; then
    step "Readings on a mainnet fork" readings_fork
    step "Crank on a mainnet fork" yarn crank:test-fork
  else
    skip "Mainnet fork tests" "run ./check.sh --fork"
  fi
}

services_lane() {
  local p
  for p in crank-service predict-client kora-gateway account-service slate-service game-day; do
    step "Tests: $p" yarn workspace "@flashstep/$p" test
  done
  step "Tests: rehearsal stack" yarn workspace @flashstep/rehearsal-deploy test
  if node -e 'require("node:sqlite")' >/dev/null 2>&1; then
    step "Tests: no-signing probe" node --test deploy/rehearsal/probe/probe.specification.mjs
  else
    skip "Tests: no-signing probe" "requires node:sqlite (use Node 24)"
  fi
}

types_lane() {
  local p
  for p in crank-service predict-client kora-gateway account-service slate-service game-day; do
    step "Types: $p" yarn workspace "@flashstep/$p" check-types
  done
  step "Types: rehearsal stack" yarn workspace @flashstep/rehearsal-deploy check-types
}

evm_lane() {
  if [ -e packages/foundry/lib/forge-std/src ]; then
    # PredictionMarket.t.sol tests the unfinished challenge exercise, not our code.
    step "EVM contracts" yarn foundry:test --no-match-path "test/PredictionMarket.t.sol"
  else
    skip "EVM contracts" "run git submodule update --init --recursive"
  fi
  [ -n "${BASE_RPC_URL:-}" ] || skip "Base fork tests" "export BASE_RPC_URL"
  step "Tests: nextjs" yarn workspace @se-2/nextjs test
  step "Types: nextjs" yarn next:check-types
  # Prototypes are throwaway, so they are not linted.
  step "Lint: nextjs" yarn next:lint --max-warnings=0 \
    --ignore-pattern 'app/prototype/**' --ignore-pattern 'components/prototype/**'
}

touch "$logs/summary"
solana_lane &
services_lane &
types_lane &
evm_lane &
wait

cat "$logs"/*.failed 2>/dev/null
printf '\n== Summary\n'
sort "$logs/summary"
grep -q '^FAILED' "$logs/summary" && exit 1
if grep -q '^SKIPPED' "$logs/summary"; then
  echo "Passed, but some checks were skipped."
else
  echo "All checks passed."
fi
