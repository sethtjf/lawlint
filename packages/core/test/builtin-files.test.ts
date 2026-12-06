import { expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { RuleSet, engineTier } from "../src/index";

const ROOT = join(import.meta.dir, "../../..");
const RULES = join(ROOT, "crates/lawlint-core/builtin/rules");

test("every builtin markdown file is a RuleSet.builtIn meta and the filename stem is the rule id", () => {
  const files = readdirSync(RULES)
    .filter((name) => name.endsWith(".md"))
    .sort();
  const metas = RuleSet.builtIn().metas();
  expect(metas.length).toBe(files.length);
  const ids = new Set(metas.map((meta) => meta.id));
  for (const file of files) {
    const stem = file.replace(/\.md$/, "");
    const text = readFileSync(join(RULES, file), "utf8");
    const idLine = text.match(/^id:\s*(.+)$/m);
    expect(idLine).not.toBeNull();
    expect(idLine?.[1]?.trim()).toBe(stem);
    expect(ids.has(`core/${stem}`)).toBe(true);
  }
});

test("engineTier covers every engine the docs generator can see", () => {
  expect(engineTier("phrase")).toBe("static");
  expect(engineTier("leading")).toBe("static");
  expect(engineTier("density")).toBe("statistical");
  expect(engineTier("statistical")).toBe("statistical");
  expect(engineTier("inferential")).toBe("inferential");
  expect(engineTier("unknown")).toBeUndefined();
});
