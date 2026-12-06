import {
  type Intent,
  type RuleExample,
  RuleSet,
  type Scope,
  type Severity,
  type Tier,
  builtInRuleSources,
  builtInSet,
  parseRule,
} from "@lawlint/core";

export interface RuleDoc {
  id: string;
  engine: string;
  tier: Tier;
  kind: "Hard rule" | "Soft rule";
  severity: Severity;
  intent: Intent;
  scope: Scope;
  description: string;
  rationale?: string;
  message?: string;
  examples: RuleExample[];
  body: string;
  flagExamples: string[];
  passExamples: string[];
}

export function bareRuleId(ruleId: string): string {
  const slash = ruleId.lastIndexOf("/");
  return slash === -1 ? ruleId : ruleId.slice(slash + 1);
}

export function ruleDocHref(ruleId: string): string {
  return `/docs/rules/${encodeURIComponent(bareRuleId(ruleId))}`;
}

export function builtInRuleIds(): string[] {
  return builtInSet()
    .metas()
    .map((meta) => bareRuleId(meta.id))
    .sort((a, b) => a.localeCompare(b));
}

export function builtInRuleDocs(): RuleDoc[] {
  return builtInRuleSources()
    .map(([file, markdown]) => parseRuleDoc(file, markdown))
    .sort((a, b) => a.id.localeCompare(b.id));
}

function stripSurroundingQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/''/g, "'");
  }
  return trimmed;
}

export function parseRuleDoc(file: string, markdown: string): RuleDoc {
  const def = parseRule(file, markdown);
  const set = RuleSet.fromSources("core", [[file, markdown]]);
  const [meta] = set.metas();
  const [rule] = set.instantiate({});
  const rubric = rule.rubric?.();

  return {
    id: bareRuleId(meta.id),
    engine: def.engine,
    tier: meta.tier,
    kind: meta.tier === "inferential" ? "Soft rule" : "Hard rule",
    severity: meta.severity,
    intent: meta.intent,
    scope: meta.scope,
    description: meta.description,
    rationale: meta.rationale,
    message: def.message,
    examples: meta.examples,
    body: rubric ? rubric.rubric : (meta.explanation ?? ""),
    flagExamples: (rubric?.flag_examples ?? []).map(stripSurroundingQuotes),
    passExamples: (rubric?.pass_examples ?? []).map(stripSurroundingQuotes),
  };
}
