#!/usr/bin/env bun
/**
 * Print `@lawlint/core` lint stats as JSON. Ground truth for the website
 * playground, which uses this package, not the Rust CLI.
 *
 *   printf '%s' "$TEXT" | bun run scripts/lint-json.mjs
 *   bun run scripts/lint-json.mjs --markdown < draft.md
 */

import { lint } from "@lawlint/core";

const markdown = process.argv.includes("--markdown");
const text = await Bun.stdin.text();
const result = lint(text, { markdown });
console.log(
  JSON.stringify(
    {
      stats: result.stats,
      diagnosticCount: result.diagnostics.length,
      diagnostics: result.diagnostics.map((d) => ({
        ruleId: d.ruleId,
        severity: d.severity,
        line: d.line,
        column: d.column,
        message: d.message,
      })),
    },
    null,
    2,
  ),
);
