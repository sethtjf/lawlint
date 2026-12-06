# Custom rule package

A user can add a Markdown rule package (`style.yaml` plus `rules/*.md`) with `--rule-dir`. `lawlint rules --json` shows merged metadata. `lawlint rules test <dir> --offline` checks flag/pass examples without an AI model.

## Sub-features

- `rules-json` lists built-ins plus `--rule-dir` packages.
- `rules-load-md` loads `.md` rules and ignores `.yaml` files under `rules/`.
- `rules-test-offline` validates examples without a model.

## How to get to it (user POV)

- `lawlint rules --json`
- `lawlint rules --json --rule-dir <dir>`
- `lawlint --rule-dir <dir> --format json`
- `lawlint rules test <dir> --offline`

## Driving it with verify-lawlint

Preconditions:

- CLI doctor passed.
- Disposable `LAWLINT_HOME`.
- A temp package:

```
$PKG/style.yaml          name: firm, version: 1.0.0
$PKG/rules/no-utilize.md phrase rule, pattern \butilize\b, id no-utilize
$PKG/rules/old.yaml      a yaml rule that must be ignored
```

- **Built-ins.** `cargo run -q -p lawlint-cli -- rules --json`. Exit 0. JSON includes `core/no-em-dash` or another known built-in. Save `$VERIFY_DIR/rules/builtins.json`.
- **Merge.** `cargo run -q -p lawlint-cli -- rules --json --rule-dir "$PKG"`. Output includes `firm/no-utilize`. Count of rules is built-ins plus 1, not plus 2.
- **Lint with package.** `printf 'We utilize this.\n' | cargo run -q -p lawlint-cli -- --rule-dir "$PKG" --format json --list`. A diagnostic `firm/no-utilize` is present.
- **Offline test.** `cargo run -q -p lawlint-cli -- rules test "$PKG" --offline`. Exit 0. Inferential examples skipped offline is expected, not a failure.
- **Proof.** Save the merged JSON and the lint JSON. Both name `firm/no-utilize`. The yaml file did not add a rule.

## Gotchas

- Loader errors include file path, field, and value. Assert the exact message when testing invalid packages; those strings are covered by `packages/core/test/loader.test.ts`.
- Unknown frontmatter fields are rejected. `.yaml` under `rules/` is ignored. Both are tests, not this drive's job unless the change is discovery itself.
- A live `--judge` run needs `lawlint init`. Without credentials, treat judge inference as untested.
