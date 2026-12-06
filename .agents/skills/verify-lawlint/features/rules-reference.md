# Rules reference

Each built-in rule has a docs page. Diagnostics still link `https://lawlint.com/rules/<id>`, so that URL redirects into `/docs/rules/<id>`.

## Sub-features

- `rules-index` lists rules under `/docs/rules`.
- `rules-legacy` redirects `/rules/<id>` to `/docs/rules/<id>`.
- `rules-page` shows kind, engine, and tier for one rule.

## How to get to it (user POV)

- Open `/docs/rules`.
- Open `/rules/no-em-dash` (legacy).
- Open `/docs/rules/no-em-dash`.
- Click a rule id in the playground diagnostics list.

## Driving it with verify-lawlint

Preconditions:

- Website doctor passed.
- `prepare:content` has run (website launch does this).

- **Legacy URL.** `curl -sS "http://127.0.0.1:$PORT/rules/no-em-dash"`. The page points at `/docs/rules/no-em-dash`. Save `$VERIFY_DIR/rules/legacy-no-em-dash.html`.
- **Docs page.** `curl -sS "http://127.0.0.1:$PORT/docs/rules/no-em-dash"`. Body contains the rule id and a Kind/Engine/Tier table. Save `$VERIFY_DIR/rules/docs-no-em-dash.html`.
- **Index.** `curl -sS "http://127.0.0.1:$PORT/docs/rules"` (or the docs rules index route the site actually serves). The listing includes `no-em-dash`.
- **Proof.** Legacy artifact targets `/docs/rules/no-em-dash`. Docs artifact contains `no-em-dash` and `Hard rule` or the current kind label.

## Gotchas

- Pages are generated from `crates/lawlint-core/builtin/rules/*.md`, the same files `gen:builtin` embeds. Filename stem must equal the rule `id`. `packages/core/test/builtin-files.test.ts` encodes that.
- Soft-rule pages include a Soft badge and may list flag/pass examples. Do not require an AI model to view the page.
