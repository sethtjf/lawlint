#!/usr/bin/env bun
/**
 * Astro `is:inline` / `define:vars` scripts are emitted verbatim. TypeScript
 * syntax in those bodies is a browser SyntaxError, and the script never runs.
 * This scan is the check that `bun run build` / `typecheck` cannot do.
 *
 * Tag boundaries come from `@astrojs/compiler-rs` so quotes, templates,
 * regex literals, and `>` in `define:vars` are not our lexer. Script bodies
 * are checked for TypeScript-only AST nodes, then parsed with acorn as
 * classic scripts or modules (`type="module"`). Bun's vm.Script is not used:
 * it accepts TypeScript.
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "@astrojs/compiler-rs";
import * as acorn from "acorn";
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

/** @param {unknown} program */
function programHasTypeScript(program) {
  if (!program) return false;
  let found = false;
  walkAst(program, (node) => {
    if (typeof node.type === "string" && node.type.startsWith("TS")) found = true;
  });
  return found;
}

/**
 * @param {string} source
 * @returns {{ attrs: string, body: string, program: object | null }[]}
 */
function collectScripts(source) {
  const { ast } = parse(source);
  /** @type {{ attrs: string, body: string, program: object | null }[]} */
  const tags = [];
  walkAst(ast, (node) => {
    if (node.type !== "JSXElement") return;
    const open = "openingElement" in node ? node.openingElement : null;
    if (!open || typeof open !== "object") return;
    const name = "name" in open ? open.name : null;
    if (!name || typeof name !== "object" || !("name" in name) || name.name !== "script") return;
    if ("selfClosing" in open && open.selfClosing) return;
    const close = "closingElement" in node ? node.closingElement : null;
    if (!close || typeof close !== "object" || !("start" in close)) return;
    if (!("end" in open) || !("name" in open) || typeof open.name !== "object") return;
    const nameNode = open.name;
    if (!("end" in nameNode) || typeof nameNode.end !== "number") return;
    if (typeof open.end !== "number" || typeof close.start !== "number") return;
    const children = "children" in node && Array.isArray(node.children) ? node.children : [];
    const astroScript = children.find(
      (child) => child && typeof child === "object" && child.type === "AstroScript",
    );
    const program =
      astroScript && typeof astroScript === "object" && "program" in astroScript
        ? astroScript.program
        : null;
    tags.push({
      attrs: source.slice(nameNode.end, open.end - 1).trim(),
      body: source.slice(open.end, close.start),
      program: program && typeof program === "object" ? program : null,
    });
  });
  return tags;
}

/**
 * @param {string} source
 * @returns {{ attrs: string, body: string }[]}
 */
export function extractScriptTags(source) {
  return collectScripts(source).map(({ attrs, body }) => ({ attrs, body }));
}

/**
 * @param {string} body
 * @param {"script" | "module"} [sourceType]
 */
export function forbiddenHits(body, sourceType = "script") {
  const source = body.trim();
  if (source.length === 0) return [];
  const typeAttr = sourceType === "module" ? ' type="module"' : "";
  return scanAstroSource(`<script is:inline${typeAttr}>\n${body}\n</script>`).map(
    (finding) => finding.id,
  );
}

/** @param {string} source @param {string} file */
export function scanAstroSource(source, file = "input.astro") {
  /** @type {{ file: string, id: string }[]} */
  const findings = [];
  for (const { attrs, body, program } of collectScripts(source)) {
    if (!isInlineScript(attrs)) continue;
    // Browsers close <script> on </script> case-insensitively, even inside
    // a JS string. Astro still treats </SCRIPT> as body text.
    if (/<\/script/i.test(body)) {
      findings.push({ file, id: "invalid-javascript" });
      continue;
    }
    if (programHasTypeScript(program)) {
      findings.push({ file, id: "invalid-javascript" });
      continue;
    }
    const trimmed = body.trim();
    if (trimmed.length === 0) continue;
    try {
      acorn.parse(trimmed, {
        ecmaVersion: "latest",
        sourceType: isModuleScript(attrs) ? "module" : "script",
      });
    } catch {
      findings.push({ file, id: "invalid-javascript" });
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
