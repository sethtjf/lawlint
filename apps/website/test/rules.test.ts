import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { builtInSet, lint } from "@lawlint/core";
import { renderIndex, renderRule } from "../scripts/generate-rule-docs";
import { SAMPLE } from "../src/components/LawlintPlayground";
import {
  bareRuleId,
  builtInRuleDocs,
  builtInRuleIds,
  parseRuleDoc,
  ruleDocHref,
} from "../src/lib/rules";

const RULES_DIR = resolve(import.meta.dirname, "../../../crates/lawlint-core/builtin/rules");

describe("website rule metadata single source of truth", () => {
  test("parseRuleDoc handles YAML features that a hand-rolled parser drops", () => {
    const markdown = `---
id: custom-rule
engine: inferential
severity: info
description: >
  Flags multi-line folded
  descriptions cleanly.
rationale: |
  First rationale line.
  Second rationale line.
examples:
  - { bad: "Inline bad example.", good: "Inline good example." }
flag_examples: ["Flag one.", "Flag two.", "Flag three."]
pass_examples: ["Pass one.", "Pass two.", "Pass three."]
---
Check every sentence carefully.
`;
    const doc = parseRuleDoc("different-filename.md", markdown);
    expect(doc.id).toBe("custom-rule");
    expect(doc.tier).toBe("inferential");
    expect(doc.kind).toBe("Soft rule");
    expect(doc.severity).toBe("suggestion");
    expect(doc.intent).toBe("detection");
    expect(doc.scope).toBe("text");
    expect(doc.description).toBe("Flags multi-line folded descriptions cleanly.\n");
    expect(doc.rationale).toBe("First rationale line.\nSecond rationale line.\n");
    expect(doc.examples).toEqual([{ bad: "Inline bad example.", good: "Inline good example." }]);
    expect(doc.flagExamples).toEqual(["Flag one.", "Flag two.", "Flag three."]);
    expect(doc.passExamples).toEqual(["Pass one.", "Pass two.", "Pass three."]);
    expect(doc.body).toBe("Check every sentence carefully.");

    const index = renderIndex([doc]);
    const ruleRows = index.split("\n").filter((line) => line.startsWith("| [`custom-rule`]"));
    expect(ruleRows).toEqual([
      "| [`custom-rule`](/docs/rules/custom-rule) | Flags multi-line folded descriptions cleanly. | `inferential` | `suggestion` |",
    ]);

    const page = renderRule(doc);
    expect(page).toContain('description: "Flags multi-line folded descriptions cleanly."\n');
  });

  test("builtInRuleDocs and builtInRuleIds share one cwd-independent @lawlint/core snapshot", () => {
    const fromFiles = readdirSync(RULES_DIR)
      .filter((file) => file.endsWith(".md"))
      .map((file) => parseRuleDoc(file, readFileSync(join(RULES_DIR, file), "utf-8")).id)
      .sort((a, b) => a.localeCompare(b));

    const prevCwd = process.cwd();
    try {
      process.chdir("/");
      const docIds = builtInRuleDocs().map((doc) => doc.id);
      const redirectIds = builtInRuleIds();
      expect(docIds).toEqual(redirectIds);
      expect(redirectIds).toEqual(fromFiles);
    } finally {
      process.chdir(prevCwd);
    }
  });

  test("every playground diagnostic href resolves to a real built-in rule doc route", () => {
    const validRoutes = new Set(builtInRuleIds().map((id) => `/docs/rules/${id}`));
    const result = lint(SAMPLE);
    expect(result.diagnostics.length).toBeGreaterThan(0);

    for (const diagnostic of result.diagnostics) {
      const href = ruleDocHref(diagnostic.ruleId);
      expect(href).not.toContain("%2F");
      expect(validRoutes.has(href)).toBe(true);
    }
  });

  test("bareRuleId strips package prefixes cleanly", () => {
    expect(bareRuleId("core/no-ai-cliches")).toBe("no-ai-cliches");
    expect(bareRuleId("simple-english/no-contractions")).toBe("no-contractions");
    expect(bareRuleId("no-em-dash")).toBe("no-em-dash");
    expect(builtInSet().metas().length).toBe(builtInRuleIds().length);
  });
});
