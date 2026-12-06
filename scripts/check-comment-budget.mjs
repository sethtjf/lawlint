#!/usr/bin/env bun
/**
 * Fail when restating `//` comments in TypeScript sources grow.
 *
 * Counts lines that are only a `//` comment in implementation `.ts`/`.tsx`
 * files. JSDoc (`/**`), `biome-ignore`, and `ts-expect-error` / `ts-ignore`
 * lines are excluded. Tests are excluded; they are allowed to narrate cases.
 *
 * `scripts/comment-budget.json` holds the current max. If the count drops,
 * lower `maxLineComments` in the same PR so the cap can only move down
 * without a deliberate, reviewed bump.
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BUDGET_PATH = join(ROOT, "scripts/comment-budget.json");

const ROOTS = [
  "packages/core/src",
  "packages/core/scripts",
  "packages/docx/src",
  "apps/website/src",
  "apps/website/scripts",
  "apps/website/pages",
  "apps/website/blume.config.ts",
  "apps/website/components.ts",
];

const SKIP_DIR = new Set(["generated", "dist", "node_modules", ".blume", ".blume-verify"]);

const IGNORE_LINE = /^\s*\/\/\s*(biome-ignore|ts-expect-error|ts-ignore|ts-nocheck|@ts-)/;

/** @param {string} line */
export function isCountedComment(line) {
  const trimmed = line.trimEnd();
  if (!/^\s*\/\//.test(trimmed)) return false;
  if (IGNORE_LINE.test(trimmed)) return false;
  return true;
}

/** @param {string} source */
export function countCommentsInSource(source) {
  let count = 0;
  for (const line of source.split("\n")) {
    if (isCountedComment(line)) count += 1;
  }
  return count;
}

/** Last path segment, using either slash style so Windows skip dirs still match. */
export function lastPathSegment(abs) {
  const parts = abs.split(/[/\\]/).filter(Boolean);
  return parts[parts.length - 1] ?? "";
}

function walk(abs, files) {
  const st = statSync(abs);
  if (st.isFile()) {
    if (/\.tsx?$/.test(abs) && !abs.endsWith(".d.ts") && !abs.includes(".test.")) {
      files.push(abs);
    }
    return;
  }
  if (!st.isDirectory()) return;
  if (SKIP_DIR.has(lastPathSegment(abs))) return;
  for (const entry of readdirSync(abs)) {
    walk(join(abs, entry), files);
  }
}

export function collectSourceFiles(root = ROOT) {
  const files = [];
  for (const rel of ROOTS) {
    const abs = join(root, rel);
    try {
      walk(abs, files);
    } catch (e) {
      if (e && typeof e === "object" && "code" in e && e.code === "ENOENT") continue;
      throw e;
    }
  }
  return files.sort();
}

export function countRepoComments(root = ROOT) {
  let total = 0;
  /** @type {{ file: string, count: number }[]} */
  const perFile = [];
  for (const file of collectSourceFiles(root)) {
    const count = countCommentsInSource(readFileSync(file, "utf8"));
    if (count > 0) perFile.push({ file: relative(root, file), count });
    total += count;
  }
  perFile.sort((a, b) => b.count - a.count);
  return { total, perFile };
}

function loadBudget() {
  const budget = JSON.parse(readFileSync(BUDGET_PATH, "utf8"));
  if (typeof budget.maxLineComments !== "number") {
    throw new Error("scripts/comment-budget.json must set maxLineComments");
  }
  return budget.maxLineComments;
}

if (import.meta.main) {
  const max = loadBudget();
  const { total, perFile } = countRepoComments();
  if (total > max) {
    console.error(`Comment budget exceeded: ${total} // lines in TypeScript sources (max ${max}).`);
    for (const { file, count } of perFile.slice(0, 15)) {
      console.error(`  ${count}\t${file}`);
    }
    console.error("Delete restating comments, or raise maxLineComments with a reason.");
    process.exit(1);
  }
  if (total < max) {
    console.error(
      `Comment count dropped to ${total} (budget ${max}). Set maxLineComments to ${total} in scripts/comment-budget.json.`,
    );
    process.exit(1);
  }
  console.log(`Comment budget ok: ${total}/${max}`);
}
