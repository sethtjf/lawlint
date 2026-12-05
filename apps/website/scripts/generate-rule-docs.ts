/**
 * Generate the docs rule reference from the built-in rule files using
 * `@lawlint/core`'s parser so docs, redirects, and engine metadata never drift.
 *
 * Output is written to `docs/rules/`, which is generated and gitignored.
 * Run via `bun run prepare:content`.
 */

import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { type RuleDoc, parseRuleDoc } from "../src/lib/rules";

const ROOT = resolve(import.meta.dirname, "..");
const RULES_SRC = resolve(ROOT, "../../crates/lawlint-core/builtin/rules");
const OUT_DIR = join(ROOT, "docs/rules");

const mdx = (text: string): string => text.replace(/([{}<>])/g, "\\$1");

const yamlString = (text: string): string => `"${text.replace(/"/g, '\\"')}"`;

const renderRule = (rule: RuleDoc): string => {
  const lines: string[] = [];

  lines.push("---");
  lines.push(`title: ${yamlString(rule.id)}`);
  if (rule.description) {
    lines.push(`description: ${yamlString(rule.description)}`);
  }
  lines.push("sidebar:");
  lines.push(`  label: ${yamlString(rule.id)}`);
  lines.push(`  badge: ${yamlString(rule.kind === "Soft rule" ? "Soft" : "Hard")}`);
  lines.push("search:");
  lines.push(`  tags: [rule, ${rule.tier}, ${rule.intent}]`);
  lines.push("---");
  lines.push("");

  lines.push("| Property | Value |");
  lines.push("| -------- | ----- |");
  lines.push(`| Kind | ${rule.kind} |`);
  lines.push(`| Engine | \`${rule.engine}\` |`);
  lines.push(`| Tier | \`${rule.tier}\` |`);
  lines.push(`| Severity | \`${rule.severity}\` |`);
  lines.push(`| Intent | \`${rule.intent}\` |`);
  lines.push(`| Scope | \`${rule.scope}\` |`);
  lines.push("");

  if (rule.intent === "style") {
    lines.push(
      ":::note\nThis is a style rule. It reports findings and participates in `--fix`, but never moves the [human-likeness score](/docs/concepts/scoring).\n:::",
    );
    lines.push("");
  }

  if (rule.rationale) {
    lines.push("## Why");
    lines.push("");
    lines.push(mdx(rule.rationale));
    lines.push("");
  }

  if (rule.examples.length > 0) {
    lines.push("## Examples");
    lines.push("");
    for (const example of rule.examples) {
      lines.push("<Columns cols={2}>");
      lines.push(`  <Column>\n    **Flagged**\n\n    ${mdx(example.bad)}\n  </Column>`);
      lines.push(`  <Column>\n    **Better**\n\n    ${mdx(example.good)}\n  </Column>`);
      lines.push("</Columns>");
      lines.push("");
    }
  }

  if (rule.body) {
    lines.push(rule.kind === "Soft rule" ? "## Rubric" : "## What it catches");
    lines.push("");
    if (rule.kind === "Soft rule") {
      lines.push(
        "This rule is evaluated by the optional [AI judge](/docs/guides/judge) against the criteria below.",
      );
      lines.push("");
    }
    lines.push(mdx(rule.body));
    lines.push("");
  }

  if (rule.flagExamples.length > 0) {
    lines.push("### Should flag");
    lines.push("");
    for (const example of rule.flagExamples) {
      lines.push(`- ${mdx(example)}`);
    }
    lines.push("");
  }

  if (rule.passExamples.length > 0) {
    lines.push("### Should pass");
    lines.push("");
    for (const example of rule.passExamples) {
      lines.push(`- ${mdx(example)}`);
    }
    lines.push("");
  }

  lines.push("## Turning it off");
  lines.push("");
  lines.push("```sh");
  lines.push(`lawlint --disable ${rule.id} draft.md`);
  lines.push("```");
  lines.push("");
  lines.push(
    "Or durably, in `.lawlint/config.json` — see [Configuration](/docs/reference/configuration).",
  );
  lines.push("");

  return lines.join("\n");
};

const renderIndex = (rules: RuleDoc[]): string => {
  const row = (rule: RuleDoc) =>
    `| [\`${rule.id}\`](/docs/rules/${rule.id}) | ${mdx(rule.description)} | \`${rule.tier}\` | \`${rule.severity}\` |`;

  const detection = rules.filter((rule) => rule.intent !== "style");
  const style = rules.filter((rule) => rule.intent === "style");

  return `---
title: Rules
description: Every built-in rule, what it catches, and whether it charges the human-likeness score.
icon: list
sidebar:
  order: 1
---

${rules.length} built-in rules ship enabled. ${detection.length} are
[detection](/docs/concepts/rules#intent-which-rules-move-the-score) rules that
charge the [score](/docs/concepts/scoring); ${style.length} are style rules that
report and fix without moving it.

\`\`\`sh
lawlint rules --json     # this table, as JSON
\`\`\`

## Detection rules

Corpus-validated to distinguish AI-generated from authentic human legal prose.

| Rule | Flags | Tier | Severity |
| ---- | ----- | ---- | -------- |
${detection.map(row).join("\n")}

## Style rules

Writing advice that says nothing about provenance. Reported and fixable; never
scored.

| Rule | Flags | Tier | Severity |
| ---- | ----- | ---- | -------- |
${style.map(row).join("\n")}

## Writing your own

Rules are Markdown files with YAML frontmatter, exactly like the built-ins. See
[Authoring rules](/docs/guides/authoring-rules).
`;
};

const rules = readdirSync(RULES_SRC)
  .filter((file) => file.endsWith(".md"))
  .map((file) => parseRuleDoc(file, readFileSync(join(RULES_SRC, file), "utf-8")))
  .sort((a, b) => a.id.localeCompare(b.id));

if (rules.length === 0) {
  throw new Error(`No rules found in ${RULES_SRC}`);
}

rmSync(OUT_DIR, { force: true, recursive: true });
mkdirSync(OUT_DIR, { recursive: true });

for (const rule of rules) {
  writeFileSync(join(OUT_DIR, `${rule.id}.mdx`), renderRule(rule));
}
writeFileSync(join(OUT_DIR, "index.mdx"), renderIndex(rules));
writeFileSync(
  join(OUT_DIR, "meta.ts"),
  `// Generated by scripts/generate-rule-docs.ts. Do not edit.
import { defineMeta } from "blume";

export default defineMeta({
  title: "Rules",
  icon: "list",
  order: 7,
  collapsed: true,
  pages: ${JSON.stringify(["index", ...rules.map((rule) => rule.id)], null, 2).replace(/\n/g, "\n  ")},
});
`,
);

console.log(`[rule-docs] wrote ${rules.length} rule pages to docs/rules/`);
