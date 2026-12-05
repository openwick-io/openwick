# Working on Openwick (for AI agents and humans)

Free, open-source TradingView alternative. Product scope: [docs/FEATURES.md](docs/FEATURES.md). Architecture:
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The tester → fixer → reviewer loop: [docs/agents/](docs/agents/README.md).

## Commands

```sh
pnpm install && npx playwright install chromium
pnpm dev                                   # http://localhost:5173  (add ?demo=1 for offline data)
pnpm typecheck && pnpm lint && pnpm test && pnpm build
pnpm e2e                                   # Playwright against the real app
pnpm engine:wasm                           # build openwick-engine/ to wasm (needs wasm-pack)
cargo test -p openwick-core                # Rust core; engine: (cd engine && cargo test --workspace)
```

## Rules

- `packages/chart` is framework-agnostic (no React). Pure math lives in `src/math/` with vitest tests.
- Drawing tools are registry entries (`packages/chart/src/drawings/*.ts`): add a `ToolDef`, add the type to
  `DRAWING_TYPES` in `types.ts`; the toolbar, hit-testing, persistence and tests pick it up. The test suite
  fails if a type has no tool.
- New UI needs `data-testid`s / ARIA so agents can drive it (list in docs/agents/harness.md).
- Tests never use the live network. No telemetry, no secrets in the repo.
- Keep the README honest: only document what works.
