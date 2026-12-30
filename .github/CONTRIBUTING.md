# Contributing to Openwick

Openwick is early. Small, focused pull requests are easiest to review. For anything larger than a
bug fix, please open an issue first so we can agree on the direction.

## Setup

Requirements: Node 20+ with [pnpm](https://pnpm.io) (`corepack enable`), and a stable Rust
toolchain (`rustup`). Desktop builds additionally need the
[Tauri system prerequisites](https://v2.tauri.app/start/prerequisites/).

```sh
pnpm install
pnpm dev          # web app at http://localhost:5173
```

## Before you push

```sh
pnpm typecheck && pnpm lint && pnpm test && pnpm build
pnpm e2e                         # Playwright against the real app (starts the dev server itself)
cargo fmt --all --check
cargo clippy -p openwick-core --all-targets -- -D warnings
cargo test -p openwick-core
```

`pnpm format` fixes Prettier issues; `cargo fmt --all` fixes Rust formatting. CI runs the same
checks.

## Guidelines

- `packages/chart` must stay framework-agnostic (no React) and keep pure math in `src/math/`
  with unit tests.
- Tests must not use the live network. Use fixtures or a local mock server.
- No telemetry or analytics, and never commit API keys or secrets.
- Drawing tools are registry entries (`packages/chart/src/drawings/*.ts`): add a `ToolDef` and the type to
  `DRAWING_TYPES` in `types.ts`; the toolbar, hit-testing, persistence and tests pick it up (the test suite fails
  if a type has no tool).
- New UI needs `data-testid`s / ARIA so tests and agents can drive it (list in
  [docs/agents/harness.md](../docs/agents/harness.md)).
- Keep the README honest: document only what works today.
- Commit messages: short imperative summary, details in the body if needed.

See [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md) for how the pieces fit together.

## License

Openwick is licensed under the [GNU AGPL, version 3 only](../LICENSE). By opening a pull request you agree that:

- you wrote the contribution yourself, or have the right to submit it,
- it is licensed under the same license,
- Elias Gottsbacher, the owner of Openwick, may also use it and license it to others under different terms, including
  commercial ones. This right is worldwide, free of charge, permanent and covers copyright and your patents that the
  contribution uses.

You keep the copyright to your work.
