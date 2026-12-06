# lawlint verification map

This directory is the source for verifying user-facing lawlint behavior. Read this index, then the feature file for the path you are proving.

## Baseline preconditions

- Repo root is the working directory.
- `bun install` has been run.
- Website, if needed, is the instance this run launched. Doctor it before driving.
- CLI drives use a disposable `LAWLINT_HOME`.
- Do not drive `apps/desktop`.

## Driving conventions

- Start from the feature file's preconditions.
- Prefer ARIA labels and visible button names over CSS selectors.
- Treat commands as literal.
- Playground numbers come from `bun run scripts/lint-json.mjs` on the same text.
- CLI numbers come from `cargo run -q -p lawlint-cli -- --format json`.
- Restore nothing global; use temp dirs. Keep proof artifacts.

## Proof and skip reporting

- Capture the action and the resulting state.
- UI proof includes a screenshot with the score or heading visible, plus an ARIA or DOM snapshot when available.
- CLI proof includes command, stdout, stderr, and exit code.
- Report an unreachable path with the command tried and the missing precondition.
- Do not mark a skipped entry point as verified through a different path.

## Feature entry contract

Each feature file starts with an H1 and one paragraph of user-visible behavior, then exactly four H2 sections: `Sub-features`, `How to get to it (user POV)`, `Driving it with verify-lawlint`, `Gotchas`.

## Features

- [Playground lint](./playground.md) covers paste, sample, score, and diagnostics in the browser.
- [CLI lint](./cli-lint.md) covers stdin/file lint, JSON stats, and `--list`.
- [Download page](./download.md) covers the `/download` compatibility URL.
- [Custom rule package](./custom-rules.md) covers `--rule-dir` loading and offline `rules test`.
- [Rules reference](./rules-reference.md) covers `/rules/<id>` and `/docs/rules/<id>`.
