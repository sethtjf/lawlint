#!/usr/bin/env bun
/**
 * Astro `is:inline` / `define:vars` scripts are emitted verbatim. TypeScript
 * syntax in those bodies is a browser SyntaxError, and the script never runs.
 * This scan is the check that `bun run build` / `typecheck` cannot do.
 *
 * Script tags are split with quote/brace-aware scanning so `>` inside
 * `define:vars={{ … }}` is not treated as the end of the opening tag.
 * Bodies are checked with the TypeScript AST for type-only syntax, then
 * parsed with acorn as classic scripts or modules (`type="module"`).
 * Bun's vm.Script is not used: it accepts TypeScript.
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import * as acorn from "acorn";
import ts from "typescript";
import { lastPathSegment } from "./check-comment-budget.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const SKIP_DIR = new Set(["node_modules", "dist", ".blume", "generated"]);

/** @param {string} attrs */
export function isInlineScript(attrs) {
  return /\bis:inline\b/.test(attrs) || /\bdefine:vars\b/.test(attrs);
}

/** @param {string} attrs */
export function isModuleScript(attrs) {
  return /\btype\s*=\s*(?:["']module["']|module\b)/i.test(attrs);
}

/**
 * Index of the `>` that closes an opening tag, skipping quoted values and
 * `{…}` / `{{…}}` expressions (Astro `define:vars`).
 * @param {string} source
 * @param {number} from
 */
export function findOpenTagEnd(source, from) {
  let quote = /** @type {string | null} */ (null);
  let brace = 0;
  for (let i = from; i < source.length; i++) {
    const c = source[i];
    if (quote) {
      if (c === "\\" && i + 1 < source.length) {
        i += 1;
        continue;
      }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      continue;
    }
    if (c === "{") {
      brace += 1;
      continue;
    }
    if (c === "}" && brace > 0) {
      brace -= 1;
      continue;
    }
    if (c === ">" && brace === 0) return i;
  }
  return -1;
}

/**
 * @param {string} source
 * @returns {{ attrs: string, body: string }[]}
 */
export function extractScriptTags(source) {
  const tags = [];
  const lower = source.toLowerCase();
  let i = 0;
  while (i < source.length) {
    const start = lower.indexOf("<script", i);
    if (start === -1) break;
    const after = start + "<script".length;
    const boundary = source[after];
    if (boundary !== undefined && !/[\s/>]/.test(boundary)) {
      i = after;
      continue;
    }
    const openEnd = findOpenTagEnd(source, after);
    if (openEnd === -1) break;
    const close = lower.indexOf("</script>", openEnd + 1);
    if (close === -1) break;
    tags.push({
      attrs: source.slice(after, openEnd).trim(),
      body: source.slice(openEnd + 1, close),
    });
    i = close + "</script>".length;
  }
  return tags;
}

/** @param {ts.Node} node */
function isTypeScriptOnly(node) {
  switch (node.kind) {
    case ts.SyntaxKind.TypeAliasDeclaration:
    case ts.SyntaxKind.InterfaceDeclaration:
    case ts.SyntaxKind.EnumDeclaration:
    case ts.SyntaxKind.ModuleDeclaration:
    case ts.SyntaxKind.ImportEqualsDeclaration:
    case ts.SyntaxKind.AsExpression:
    case ts.SyntaxKind.TypeAssertionExpression:
    case ts.SyntaxKind.SatisfiesExpression:
    case ts.SyntaxKind.NonNullExpression:
    case ts.SyntaxKind.TypeParameter:
      return true;
    default:
      break;
  }
  if (ts.isHeritageClause(node) && node.token === ts.SyntaxKind.ImplementsKeyword) {
    return true;
  }
  if ("type" in node && node.type && ts.isTypeNode(/** @type {ts.TypeNode} */ (node.type))) {
    return true;
  }
  if (
    "typeArguments" in node &&
    Array.isArray(node.typeArguments) &&
    node.typeArguments.length > 0
  ) {
    return true;
  }
  if (ts.isImportDeclaration(node) && node.importClause?.isTypeOnly) return true;
  if (ts.isExportDeclaration(node) && node.isTypeOnly) return true;
  return false;
}

/** @param {string} source */
export function hasTypeScriptOnlySyntax(source) {
  const sf = ts.createSourceFile(
    "inline.ts",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  let found = false;
  /** @param {ts.Node} node */
  const visit = (node) => {
    if (found) return;
    if (isTypeScriptOnly(node)) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/**
 * @param {string} body
 * @param {"script" | "module"} [sourceType]
 */
export function forbiddenHits(body, sourceType = "script") {
  const source = body.trim();
  if (source.length === 0) return [];
  if (hasTypeScriptOnlySyntax(source)) return ["invalid-javascript"];
  try {
    acorn.parse(source, { ecmaVersion: "latest", sourceType });
    return [];
  } catch {
    return ["invalid-javascript"];
  }
}

/** @param {string} source @param {string} file */
export function scanAstroSource(source, file = "input.astro") {
  /** @type {{ file: string, id: string }[]} */
  const findings = [];
  for (const { attrs, body } of extractScriptTags(source)) {
    if (!isInlineScript(attrs)) continue;
    const sourceType = isModuleScript(attrs) ? "module" : "script";
    for (const id of forbiddenHits(body, sourceType)) {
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
