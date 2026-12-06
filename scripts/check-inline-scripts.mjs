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

// WHATWG MIME Sniffing Standard §4.3 JavaScript MIME type essences plus
// HTML's "module" and empty-string classic-script defaults.
const JS_SCRIPT_TYPES = new Set([
  "",
  "module",
  "application/ecmascript",
  "application/javascript",
  "application/x-ecmascript",
  "application/x-javascript",
  "text/ecmascript",
  "text/javascript",
  "text/javascript1.0",
  "text/javascript1.1",
  "text/javascript1.2",
  "text/javascript1.3",
  "text/javascript1.4",
  "text/javascript1.5",
  "text/jscript",
  "text/livescript",
  "text/x-ecmascript",
  "text/x-javascript",
]);

/** @param {string} attrs */
export function isInlineScript(attrs) {
  return /\bis:inline\b/.test(attrs) || /\bdefine:vars\b/.test(attrs);
}

/** @param {string} attrs */
export function isModuleScript(attrs) {
  return /\btype\s*=\s*(?:["']module["']|module\b)/i.test(attrs);
}

/** @param {unknown} attr */
function attrName(attr) {
  if (!attr || typeof attr !== "object" || attr.type !== "JSXAttribute") return undefined;
  const name = "name" in attr ? attr.name : undefined;
  if (typeof name === "string") return name;
  if (name && typeof name === "object" && "name" in name && typeof name.name === "string") {
    return name.name;
  }
  return undefined;
}

/** @param {unknown} node */
function unwrapExpr(node) {
  let current = node;
  while (current && typeof current === "object") {
    if (current.type === "ParenthesizedExpression" && "expression" in current) {
      current = current.expression;
      continue;
    }
    if (current.type === "JSXExpressionContainer" && "expression" in current) {
      current = current.expression;
      continue;
    }
    break;
  }
  return current;
}

/** @param {unknown} node @returns {string | undefined} */
function staticString(node) {
  const current = unwrapExpr(node);
  if (!current || typeof current !== "object") return undefined;
  if (current.type === "Literal") {
    if (typeof current.value === "string") return current.value;
    if (current.value === null) return "";
    return undefined;
  }
  if (
    current.type === "TemplateLiteral" &&
    Array.isArray(current.expressions) &&
    current.expressions.length === 0 &&
    Array.isArray(current.quasis) &&
    current.quasis.length === 1
  ) {
    const quasiVal = current.quasis[0]?.value;
    if (quasiVal && typeof quasiVal === "object") {
      if (typeof quasiVal.cooked === "string") return quasiVal.cooked;
      if (typeof quasiVal.raw === "string") return quasiVal.raw;
    }
  }
  if (current.type === "Identifier" && current.name === "undefined") return "";
  return undefined;
}

/** @param {unknown} program @returns {Map<string, string>} */
function frontmatterConstStrings(program) {
  /** @type {Map<string, string>} */
  const bindings = new Map();
  const body = program && typeof program === "object" && "body" in program ? program.body : null;
  if (!Array.isArray(body)) return bindings;
  for (const stmt of body) {
    if (!stmt || typeof stmt !== "object" || stmt.type !== "VariableDeclaration") continue;
    if (stmt.kind !== "const") continue;
    const declarations = "declarations" in stmt ? stmt.declarations : null;
    if (!Array.isArray(declarations)) continue;
    for (const decl of declarations) {
      if (!decl || typeof decl !== "object") continue;
      const id = "id" in decl ? decl.id : null;
      if (!id || typeof id !== "object" || id.type !== "Identifier") continue;
      if (typeof id.name !== "string") continue;
      const value = staticString("init" in decl ? decl.init : undefined);
      if (value === undefined || bindings.has(id.name)) {
        bindings.delete(id.name);
        continue;
      }
      bindings.set(id.name, value);
    }
  }
  return bindings;
}

/**
 * @param {unknown[]} attributes
 * @param {Map<string, string>} bindings
 * @returns {string | undefined}
 */
function scriptTypeEssence(attributes, bindings) {
  const typeAttr = attributes.find((attr) => attrName(attr)?.toLowerCase() === "type");
  if (!typeAttr || typeof typeAttr !== "object") return "";
  if (!("value" in typeAttr) || typeAttr.value === null || typeAttr.value === undefined) {
    return "";
  }
  let value = staticString(typeAttr.value);
  if (value === undefined) {
    const expr = unwrapExpr(typeAttr.value);
    if (
      expr &&
      typeof expr === "object" &&
      expr.type === "Identifier" &&
      typeof expr.name === "string"
    ) {
      value = bindings.get(expr.name);
    }
  }
  if (value === undefined) return undefined;
  return value.split(";", 1)[0].trim().toLowerCase();
}

/** @param {string | undefined} essence */
export function isExecutableJsType(essence) {
  if (essence === undefined) return true;
  return JS_SCRIPT_TYPES.has(essence);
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
 * @returns {{ attrs: string, body: string, program: object | null, attributes: unknown[], bindings: Map<string, string> }[]}
 */
function collectScripts(source) {
  const { ast } = parse(source);
  const frontmatter =
    ast && typeof ast === "object" && "frontmatter" in ast ? ast.frontmatter : null;
  const frontmatterProgram =
    frontmatter && typeof frontmatter === "object" && "program" in frontmatter
      ? frontmatter.program
      : null;
  const bindings = frontmatterConstStrings(frontmatterProgram);
  /** @type {{ attrs: string, body: string, program: object | null, attributes: unknown[], bindings: Map<string, string> }[]} */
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
    const attributes =
      "attributes" in open && Array.isArray(open.attributes) ? open.attributes : [];
    tags.push({
      attrs: source.slice(nameNode.end, open.end - 1).trim(),
      body: source.slice(open.end, close.start),
      program: program && typeof program === "object" ? program : null,
      attributes,
      bindings,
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
  for (const { attrs, body, program, attributes, bindings } of collectScripts(source)) {
    if (!isInlineScript(attrs)) continue;
    const essence = scriptTypeEssence(attributes, bindings);
    if (!isExecutableJsType(essence)) continue;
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
        sourceType: essence === "module" || isModuleScript(attrs) ? "module" : "script",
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
