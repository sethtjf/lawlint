# lawlint

`packages/core` is the canonical engine. It is TypeScript. New engine work goes there.

Rust crates still ship the released CLI and keep the parity goldens honest. Do not add features or lint policy in `crates/` unless CI on those crates is red. Builtin rule markdown still lives in `crates/lawlint-core/builtin`; after editing it, run `bun run --cwd packages/core gen:builtin`.

## Layout

- `packages/core` — lint engine (`@lawlint/core`). Browser-safe; filesystem loading is `./node`.
- `packages/docx` — Word projection and tracked-change fixes.
- `packages/simple-english` — extra rule package.
- `apps/website` — docs and playground. The playground calls `@lawlint/core` in-browser, not WASM.
- `apps/desktop` — archived Tauri prototype. Not a workspace member, not a release surface.
- `crates/` — CLI, WASM, judge, eval. Being retired.
- `parity/golden` — Rust-captured fixtures replayed by `packages/core` and `packages/docx` tests.

## Commands

Toolchain: Bun 1.3.14 (`.bun-version`), Node 22 (`.nvmrc`), TypeScript 5.9.3, Biome 1.9.4.

From the repo root:

- `bun run lint`
- `bun run typecheck`
- `bun run test:ts`
- `bun run check:agent` — comment budget and inline-script policy
- `bun run build` — website, including generated rule docs
- `bun run --cwd packages/core gen:builtin --check`

CI also runs `cargo fmt`, `clippy`, `cargo test`, and `cargo audit` so the still-shipping CLI stays green.

## Skills

Project skills live in `.agents/skills/` and are linked from `.cursor/skills` and `.claude/skills`.

- `testing-lawlint` — automated tests and CI.
- `verify-lawlint` — drive the CLI and website the way a user does.
