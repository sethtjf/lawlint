# Playground lint

The playground lets a user paste or drop text in the browser, see a human-likeness score, and click diagnostics. Nothing is sent to a server. Linting uses `@lawlint/core` in the page.

## Sub-features

- `playground-open` shows the editor on `/playground`.
- `playground-sample` loads the built-in sample and reports issues.
- `playground-paste` lints pasted text and matches `scripts/lint-json.mjs`.
- `playground-markdown` toggles `Treat as Markdown`.
- `playground-clear` empties the editor.

## How to get to it (user POV)

- Open `/playground` on the website this run launched.
- Choose `Load sample`.
- Focus the textbox named `Text to lint` and paste.
- Toggle `Treat as Markdown`.
- Choose `Clear`.

## Driving it with verify-lawlint

Preconditions:

- Website doctor passed on `http://127.0.0.1:$PORT/playground`.
- `$VERIFY_DIR` exists.

- **Open.** Go to `/playground`. Wait until the React island is hydrated (network idle, then a couple of seconds). The heading reads `Try lawlint in your browser`. A textbox named `Text to lint` is present.
- **Sample.** Choose `Load sample`. The score is not `–`. The diagnostics list is non-empty. Words, sentences, and issues counters are populated.
- **Ground truth.** Copy the editor text. Run `printf '%s' "$TEXT" | bun run scripts/lint-json.mjs`. `stats.score`, `stats.wordCount`, `stats.sentenceCount`, and `diagnosticCount` match the page.
- **Paste.** Choose `Clear`, paste `It is important to note that we delve into the landscape.` Run `lint-json.mjs` on that sentence. The page score and issue count match. A diagnostic for `core/no-ai-cliches` or `core/no-throat-clearing` is visible.
- **Markdown.** Toggle `Treat as Markdown` on a short Markdown draft. Re-run `lint-json.mjs --markdown` on the same draft and compare.
- **Proof.** Screenshot `$VERIFY_DIR/playground/score.png` showing the score and at least one diagnostic. Save `$VERIFY_DIR/playground/ground-truth.json` from `lint-json.mjs`.

## Gotchas

- Computer-use `type` often cannot emit `—` (U+2014). Paste instead. If you did type and dashes vanished, compare against dash-stripped text or the proof is invalid.
- The playground does not call the Rust CLI. A CLI mismatch is a parity bug, not a playground failure.
- Empty editor shows score `–` and "Waiting for a draft". That is not a lint result of 100.
- Soft (AI) rules do not run in the playground. Do not expect inferential findings here.
- `Load sample` does nothing until the React island hydrates. Wait for network idle, then a couple of seconds, before clicking. An early click leaves the score at `–`.
