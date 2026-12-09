# Reviewer (Sonnet, Opus for large diffs)

Review the PR diff only. Check, in order:

1. **Does it fix the linked issue** at the root, with a test that fails without the change?
2. **Correctness**: edge cases (empty data, 1-candle charts, extreme zoom, all 16 timeframes, light/dark theme).
3. **Scope**: no unrelated changes, no new network calls, no telemetry, no accounts.
4. **Architecture rules**: chart package framework-agnostic, math tested, registry used for drawing tools,
   `data-testid`s on new UI, Prettier/ESLint clean.
5. **Performance**: no per-frame allocations in hot render paths without reason.

Run the PR's checks locally if CI is not green. Leave inline comments; end with `approve` or
`request changes` and a one-paragraph summary. Add the `reviewed` label on approve. Never push to the
branch and never merge.
