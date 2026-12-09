#!/usr/bin/env bash
# User steps for ticket 23 (Streamer-signed markets). NOT run by agents: it needs devnet, the
# Squads multisig and a Kora node. Read, set the variables, then run the pieces you want.
set -euo pipefail
: "${PROGRAM_ID:?predict_fork program id on the target cluster}"
: "${RPC_URL:?devnet RPC}"
cat <<'MSG'
1. Fund the rent pool (product wallet, plain SOL transfer to the PDA):
     rent_pool = PDA(["rent_pool"], $PROGRAM_ID)   (call init_rent_pool once, anyone pays)
   Each opening lends ~0.025 SOL (a pair ~0.045 SOL) and close_market_accounts returns
   about a third of it (vault-side accounts); mints and the Market itself stay locked.
2. Squads 2-of-3 (the vault authority) proposes and approves, per Streamer:
     set_streamer(wallet, stream_id[32], mint, verified=true, quote_usdc)
   Revoke with verified=false. The vault opener (Crank key) may refresh quote_usdc only.
3. Kora: allow-list these in the Kora signer config so it sponsors only openings:
     programs:  $PROGRAM_ID (instructions advance_rent, open_market), ComputeBudget
     fee payer: the Kora key; the Streamer wallet needs no SOL
   The transaction is [SetComputeUnitLimit 1_400_000, advance_rent, open_market (x2 for a pair)],
   versioned (v0) with an address lookup table for a pair.
4. Console and desk (fork mode): run `streamer:start` with STREAMER_MODE=fork, KORA_URL, KORA_FEE_PAYER (Kora's
   signer address), FORK_COLLATERAL_MINT, FORK_LOOKUP_TABLE; create that table once (create + extend with
   forkLookupTableAddresses(FORK_COLLATERAL_MINT) from @flashstep/predict-client). Set NEXT_PUBLIC_FORK_COLLATERAL_MINT,
   NEXT_PUBLIC_READINGS_PROGRAM and NEXT_PUBLIC_DEVNET_RPC on the app. Confirm Kora's `signAndSendTransaction` request shape
   against your Kora version (the client follows its published JSON-RPC docs; untested against a live node).
5. Smoke test on devnet with a verified test Streamer: yarn workspace @flashstep/predict-client
   exposes openInstructions(); sign with the Streamer, send through Kora, then check the
   Market account and that the rent pool dropped by the advance.
MSG
