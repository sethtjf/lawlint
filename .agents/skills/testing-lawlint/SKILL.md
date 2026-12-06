---
name: testing-lawlint
description: Run lawlint's automated tests and CI checks. Use when changing the TypeScript engine, rule loader, website, or CI, before claiming a change works.
---

# Testing lawlint

`packages/core` is the canonical engine. The playground imports `@lawlint/core`. The released CLI is still the Rust crate; parity goldens under `parity/golden` keep them aligned.

`apps/desktop` is an archived prototype. Do not include it in verification.

## Commands

From the repo root:

```bash
bun run lint
bun run typecheck
bun run check:agent
bun run test:ts
bun run --cwd packages/core gen:builtin --check
bun run build
```

CI also runs `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings`, `cargo test --workspace --locked`, `cargo run --locked --release -p lawlint-eval --bin parity_capture -- --check`, and `cargo run --locked -p lawlint-cli -- rules test packages/simple-english --offline`.

To drive the CLI or website as a user, use the `verify-lawlint` skill.

## Encoded checks (do not restate as prose)

- Rule-package validation (unknown fields, inferential example counts, severity caps, `.yaml` files under `rules/` ignored): `packages/core/test/loader.test.ts`, `packages/core/test/registry.test.ts`.
- Builtin markdown files match `RuleSet.builtIn()` and website rule URLs: `packages/core/test/builtin-files.test.ts`.
- Astro `define:vars` / `is:inline` scripts must be plain JavaScript: `bun run check:inline-scripts`.
- `//` comments in TS sources cannot grow: `bun run check:comments`.

## Environment

Bun 1.3.14, Node 22, Rust stable. Website work does not need `wasm-pack`. Release and deploy secrets are listed in the README; they are not required for local tests.
