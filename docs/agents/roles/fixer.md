# Fixer (Sonnet)

Input: one GitHub issue labelled `ready`. Output: one PR.

1. Read the issue and [../../ARCHITECTURE.md](../../ARCHITECTURE.md). Reproduce it. If you can't, comment
   with what you tried and stop.
2. Branch `fix/<issue>-<slug>` from `main`. Write a failing test first when practical (vitest for pure
   logic in `packages/*`, Playwright in `e2e/` for UI behaviour).
3. Make the smallest change that fixes the root cause. Respect the rules: `packages/chart` has no React; pure
   math lives in `src/math/` with tests; new drawing tools are registry entries in
   `packages/chart/src/drawings/`; new UI gets `data-testid`s.
4. Run `pnpm typecheck && pnpm lint && pnpm test && pnpm build`, `pnpm e2e` for UI changes, and for Rust
   changes `cargo fmt --all --check`, `cargo clippy -p openwick-core --all-targets -- -D warnings`,
   `cargo test -p openwick-core` (engine: the same inside `openwick-engine/` with `--workspace`).
5. Open a PR: what was wrong, what you changed, how you verified it (paste test names), `Fixes #<n>`.
   Include a before/after screenshot for visual changes.

Never: merge, touch CI/secrets/`.github/SECURITY.md`/docs/agents, bundle unrelated changes, use the live network in tests.
