---
name: verify-lawlint
description: Drive lawlint the way a user does (CLI and website playground) and capture proof that a change works. Use after engine, CLI, playground, download, or rule-docs changes, not for unit-test-only work.
---

# Verify lawlint

Two user surfaces: the native CLI (`crates/lawlint-cli`) and the website (`apps/website`, playground plus docs). The playground lints with `@lawlint/core` in the browser. The CLI still lints with the Rust engine. Compare playground numbers to `scripts/lint-json.mjs`, not to `cargo run -p lawlint-cli`, unless the change is specifically CLI parity.

Read `features/README.md`, then the feature file for the path under test.

## Launch

**CLI.** No long-lived process. From the repo root, after `cargo build -p lawlint-cli`:

```bash
cargo run -q -p lawlint-cli -- --version
```

Each drive is its own command. Set `LAWLINT_HOME` and `XDG_CONFIG_HOME` to a disposable directory so a developer config or API key cannot change results. Do not pass `--judge` unless the feature file says to.

**Website.** From an empty or existing checkout with `bun install` already done:

```bash
bun run --cwd apps/website dev -- --port "$PORT"
```

Default port is `4321`. Pick a free port if 4321 is taken. Ready when `curl -sf "http://127.0.0.1:$PORT/playground"` returns HTML that contains `Try lawlint in your browser`. First start runs `prepare:content` (rule docs + changelog) and can take 15-30s. Record the PID of the process this run started.

Do not start a second website against a port this run does not own. `apps/desktop` is archived; do not launch it.

## Doctor

Run before the first drive and after any failed drive.

**CLI.**

```bash
LAWLINT_HOME="$VERIFY_HOME" XDG_CONFIG_HOME="$VERIFY_HOME/xdg" \
  cargo run -q -p lawlint-cli -- --version
```

Expect exit 0 and a version string. If this uses a binary you did not just build, rebuild.

**Website.**

```bash
curl -sS -o /tmp/lawlint-doctor-playground.html -w '%{http_code}' \
  "http://127.0.0.1:$PORT/playground"
```

Expect HTTP 200 and the heading `Try lawlint in your browser` in the body. Confirm the listener is the PID this run started (`ss -ltnp | grep ":$PORT"` or equivalent), not some other process.

```bash
curl -sS "http://127.0.0.1:$PORT/download"
```

Expect a redirect stub to `/docs/installation` (canonical link or `window.location.replace`), not OS-specific download buttons. `/download` is a compatibility URL.

If doctor fails, stop driving. Fix launch or report the unmet precondition.

## Drive

Follow the matching file under `features/`. Prefer:

- Playground: the textarea `aria-label="Text to lint"`, buttons named `Load sample`, `Clear`, `Treat as Markdown`.
- CLI: `cargo run -q -p lawlint-cli --` plus the flags in the feature file, with `LAWLINT_HOME` set.
- Playground ground truth:

```bash
printf '%s' "$TEXT" | bun run scripts/lint-json.mjs
```

Add `--markdown` when the playground checkbox is on.

Paste text into the playground. Do not rely on a computer-use `type` action for U+2014 (em dash); many drivers drop it and `core/no-em-dash-overuse` then disagrees with ground truth.

Do not call internal setters or `lint()` from the browser console and call that a user proof. The user path is the textarea, sample button, or file drop, then the score and diagnostics list.

A live AI judge run needs `lawlint init` and a hosted key. Without one, skip inferential rules and say so. `--offline` / omitted `--judge` is the default for this skill.

## Evidence

Store artifacts under `$VERIFY_DIR` (default `/tmp/lawlint-verify-$RUN_ID/`). Create it at launch. Cleanup must not delete it.

- CLI: the exact command, exit code, stdout, stderr. For JSON, keep the parsed `stats` and `ruleId` list.
- Playground: a screenshot of the score plus diagnostics after the action, and the `lint-json.mjs` output for the same text. Both must name `score`, `wordCount`, `sentenceCount`, and diagnostic count.
- Mutations (`--fix`, download report): a second read of the file or a downloaded artifact, not only the on-screen status.
- Record the feature id and entry point on every artifact.

Proof is the user action and the resulting state. A green unit test is not this skill's proof.

## Cleanup

Kill only the website PID this run started. Do not `pkill -f bun` or `pkill -f astro`. Remove `$VERIFY_HOME` if you created it. Leave `$VERIFY_DIR` in place.

If a drive fails, still run cleanup for processes and scratch dirs, then keep the evidence.

## Helpers

- `bun run scripts/lint-json.mjs` — `@lawlint/core` JSON stats from stdin. This is playground ground truth.
- `bun run check:inline-scripts` — Astro inline scripts contain no TypeScript syntax.
- `bun run check:comments` — `//` comment cap.
- Feature recipes: `features/`.
