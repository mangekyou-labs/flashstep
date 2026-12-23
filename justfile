# Run every test and type check. `just check --fork` adds the mainnet fork tests
check *args:
    ./check.sh {{args}}
