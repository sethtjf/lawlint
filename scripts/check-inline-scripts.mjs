#!/usr/bin/env bun
/**
 * Astro `is:inline` / `define:vars` scripts are emitted verbatim. TypeScript
 * syntax in those bodies is a browser SyntaxError, and the script never runs.
 * This scan is the check that `bun run build` / `typecheck` cannot do.
 *
 * Bodies are parsed as classic scripts with acorn (not Bun's vm.Script, which
 * accepts TypeScript). A string that mentions "type" is fine; a type
 * annotation is not. `foo<T>(x)` parses as `(foo < T) > (x)` and is flagged
 * too — that is the download-page failure mode, and it is not a querySelector
 * call at runtime.
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import * as acorn from "acorn";
import { lastPathSegment } from "./check-comment-budget.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const SKIP_DIR = new Set(["node_modules", "dist", ".blume", "generated"]);

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/g;

/** @param {string} attrs */
export function isInlineScript(attrs) {
  return /\bis:inline\b/.test(attrs) || /\bdefine:vars\b/.test(attrs);
}

/** @param {unknown} node */
function looksLikeTsGeneric(node) {
  return (
    node !== null &&
    typeof node === "object" &&
    "type" in node &&
    node.type === "BinaryExpression" &&
    "operator" in node &&
    node.operator === ">" &&
    "left" in node &&
    looksLikeLt(node.left)
  );
}

/** @param {unknown} node */
function looksLikeLt(node) {
  return (
    node !== null &&
    typeof node === "object" &&
    "type" in node &&
    node.type === "BinaryExpression" &&
    "operator" in node &&
    node.operator === "<"
  );
}

/** @param {unknown} node @param {(n: object) => void} visit */
function walkAst(node, visit) {
  if (node === null || typeof node !== "object") return;
  if ("type" in node && typeof node.type === "string") visit(node);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const item of value) walkAst(item, visit);
    } else {
      walkAst(value, visit);
    }
  }
}

/** @param {string} body */
export function forbiddenHits(body) {
  const source = body.trim();
  if (source.length === 0) return [];
  try {
    const ast = acorn.parse(source, { ecmaVersion: "latest", sourceType: "script" });
    let generic = false;
    walkAst(ast, (node) => {
      if (looksLikeTsGeneric(node)) generic = true;
    });
    return generic ? ["invalid-javascript"] : [];
  } catch {
    return ["invalid-javascript"];
  }
}

/** @param {string} source @param {string} file */
export function scanAstroSource(source, file = "input.astro") {
  /** @type {{ file: string, id: string }[]} */
  const findings = [];
  for (const match of source.matchAll(SCRIPT_RE)) {
    const attrs = match[1] ?? "";
    const body = match[2] ?? "";
    if (!isInlineScript(attrs)) continue;
    for (const id of forbiddenHits(body)) {
      findings.push({ file, id });
    }
  }
  return findings;
}

function walkAstro(abs, files) {
  const st = statSync(abs);
  if (st.isFile()) {
    if (abs.endsWith(".astro")) files.push(abs);
    return;
  }
  if (!st.isDirectory()) return;
  if (SKIP_DIR.has(lastPathSegment(abs))) return;
  for (const entry of readdirSync(abs)) {
    walkAstro(join(abs, entry), files);
  }
}

export function scanRepo(root = ROOT) {
  const files = [];
  walkAstro(join(root, "apps/website"), files);
  /** @type {{ file: string, id: string }[]} */
  const findings = [];
  for (const file of files) {
    findings.push(...scanAstroSource(readFileSync(file, "utf8"), relative(root, file)));
  }
  return findings;
}

if (import.meta.main) {
  const findings = scanRepo();
  if (findings.length > 0) {
    console.error("TypeScript syntax in an Astro inline/define:vars script:");
    for (const { file, id } of findings) {
      console.error(`  ${file}: ${id}`);
    }
    process.exit(1);
  }
  console.log("Inline Astro scripts contain no TypeScript-only syntax.");
}
