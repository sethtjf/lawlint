# CLI lint

The released `lawlint` binary lints a file or stdin, prints a coverage summary and human-likeness score, and can emit JSON.

## Sub-features

- `cli-stdin` lints stdin with a pretty summary.
- `cli-json` emits `diagnostics` and `stats` (`score`, `wordCount`, `sentenceCount`).
- `cli-list` prints findings with `--list`.
- `cli-file` lints a `.txt` or `.md` path.

## How to get to it (user POV)

- `lawlint` with no file (stdin).
- `lawlint --format json`.
- `lawlint --list`.
- `lawlint draft.md`.

## Driving it with verify-lawlint

Preconditions:

- CLI doctor passed.
- `VERIFY_HOME` is a disposable directory exported as `LAWLINT_HOME` and `XDG_CONFIG_HOME`.
- Working directory is `VERIFY_HOME` or another temp dir, not a repo with `.lawlint/config.json` unless the feature needs one.

- **Stdin pretty.** `printf 'We map the landscape of this matter.\n' | cargo run -q -p lawlint-cli -- --list`. Exit 0. Stdout contains `core/no-ai-cliches` and `Human-likeness`.
- **JSON.** Same text with `--format json`. Exit 0. JSON has `diagnostics[0].ruleId` and `stats.wordCount`. Save stdout to `$VERIFY_DIR/cli/lint.json`.
- **File.** Write the same sentence to `$VERIFY_HOME/draft.txt`. `cargo run -q -p lawlint-cli -- --format json $VERIFY_HOME/draft.txt`. `stats` match the stdin run.
- **Proof.** Keep the JSON file and the pretty stdout. Both name the rule id and the score.

## Gotchas

- Without `LAWLINT_HOME`, a local `~/.lawlint` config can enable the AI judge and change the score.
- Soft rules need a configured model. Default drives are hard rules only.
- Exit 1 means findings over `--max-warnings`, not a crash. JSON still printed.
- Playground ground truth is `scripts/lint-json.mjs`. Use that for UI comparison; use this CLI path when the change is the CLI itself.
