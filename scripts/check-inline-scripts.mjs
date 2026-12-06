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

/** HTML character references that appear in markup attribute literals. */
const HTML_NAMED_REFS = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  sol: "/",
  plus: "+",
};

/**
 * Decode HTML character references in a markup attribute value. Numeric
 * refs (`&#47;`, `&#x2F;`) and a small named set (`&sol;`) are enough for
 * MIME essences. Expression strings are not decoded: Astro HTML-escapes
 * them on render, so `type={"text&#47;javascript"}` is not a JS MIME type.
 *
 * @param {string} text
 */
function decodeHtmlCharacterReferences(text) {
  return text.replace(
    /&(?:#x([0-9a-fA-F]+)|#([0-9]+)|([a-zA-Z][a-zA-Z0-9]*));/g,
    (entity, hex, dec, named) => {
      if (hex !== undefined) {
        const code = Number.parseInt(hex, 16);
        return Number.isInteger(code) && code >= 0 && code <= 0x10ffff
          ? String.fromCodePoint(code === 0 ? 0xfffd : code)
          : entity;
      }
      if (dec !== undefined) {
        const code = Number(dec);
        return Number.isInteger(code) && code >= 0 && code <= 0x10ffff
          ? String.fromCodePoint(code === 0 ? 0xfffd : code)
          : entity;
      }
      const key = named.toLowerCase();
      return Object.hasOwn(HTML_NAMED_REFS, key) ? HTML_NAMED_REFS[key] : entity;
    },
  );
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

/**
 * @param {unknown} node
 * @param {{ decodeHtml?: boolean }} [options]
 * @returns {string | undefined}
 */
function staticString(node, options = {}) {
  const current = unwrapExpr(node);
  if (!current || typeof current !== "object") return undefined;
  if (current.type === "Literal") {
    if (typeof current.value === "string") {
      return options.decodeHtml ? decodeHtmlCharacterReferences(current.value) : current.value;
    }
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

/** @param {unknown} node @param {Set<string>} names */
function collectBindingNames(node, names) {
  if (!node || typeof node !== "object" || !("type" in node)) return;
  if (node.type === "Identifier" && typeof node.name === "string") {
    names.add(node.name);
    return;
  }
  if (node.type === "AssignmentPattern" && "left" in node) {
    collectBindingNames(node.left, names);
    return;
  }
  if (node.type === "RestElement" && "argument" in node) {
    collectBindingNames(node.argument, names);
    return;
  }
  if (node.type === "ArrayPattern" && Array.isArray(node.elements)) {
    for (const element of node.elements) collectBindingNames(element, names);
    return;
  }
  if (node.type === "ObjectPattern" && Array.isArray(node.properties)) {
    for (const prop of node.properties) {
      if (!prop || typeof prop !== "object") continue;
      if (prop.type === "RestElement") collectBindingNames(prop.argument, names);
      else if (prop.type === "Property" && "value" in prop) collectBindingNames(prop.value, names);
    }
  }
}

/** @param {string} value */
function mimeEssence(value) {
  return value.split(";", 1)[0].trim().toLowerCase();
}

/**
 * @param {unknown} node
 * @param {Map<string, string>} bindings
 * @param {Set<string>} shadowed
 * @param {boolean} decodeHtml
 * @returns {{ kind: "value", value: string } | { kind: "omit" } | { kind: "unknown" }}
 */
function resolvedTypeNode(node, bindings, shadowed, decodeHtml) {
  if (node === null || node === undefined) return { kind: "value", value: "" };
  const current = unwrapExpr(node);
  if (
    current &&
    typeof current === "object" &&
    current.type === "Literal" &&
    current.value === null
  ) {
    return { kind: "omit" };
  }
  if (
    current &&
    typeof current === "object" &&
    current.type === "Identifier" &&
    current.name === "undefined"
  ) {
    return { kind: "omit" };
  }
  let value = staticString(node, { decodeHtml });
  if (value === undefined) {
    const expr = unwrapExpr(node);
    if (
      expr &&
      typeof expr === "object" &&
      expr.type === "Identifier" &&
      typeof expr.name === "string" &&
      !shadowed.has(expr.name)
    ) {
      value = bindings.get(expr.name);
    }
  }
  if (value === undefined) return { kind: "unknown" };
  return { kind: "value", value };
}

/**
 * First `type` this spread emits, if it can be decided statically. Astro
 * omits `null` / `undefined` entries, so those do not hide a later type.
 *
 * @param {unknown} attr
 * @param {Map<string, string>} bindings
 * @param {Set<string>} shadowed
 * @returns {{ kind: "none" } | { kind: "omit" } | { kind: "value", value: string } | { kind: "unknown" }}
 */
function typeFromSpread(attr, bindings, shadowed) {
  if (!attr || typeof attr !== "object" || attr.type !== "JSXSpreadAttribute") {
    return { kind: "none" };
  }
  const arg = unwrapExpr("argument" in attr ? attr.argument : undefined);
  if (!arg || typeof arg !== "object" || arg.type !== "ObjectExpression")
    return { kind: "unknown" };
  if (!Array.isArray(arg.properties)) return { kind: "unknown" };
  /** @type {{ kind: "none" } | { kind: "omit" } | { kind: "value", value: string }} */
  let emitted = { kind: "none" };
  for (const prop of arg.properties) {
    if (!prop || typeof prop !== "object") return { kind: "unknown" };
    if (prop.type === "SpreadElement") return { kind: "unknown" };
    if (prop.type !== "Property") return { kind: "unknown" };
    if ("computed" in prop && prop.computed) return { kind: "unknown" };
    const key = "key" in prop ? prop.key : undefined;
    if (!key || typeof key !== "object") return { kind: "unknown" };
    let name;
    if (key.type === "Identifier" && typeof key.name === "string") name = key.name;
    else if (key.type === "Literal" && typeof key.value === "string") name = key.value;
    else return { kind: "unknown" };
    if (name.toLowerCase() !== "type") continue;
    const resolved = resolvedTypeNode(
      "value" in prop ? prop.value : undefined,
      bindings,
      shadowed,
      false,
    );
    if (resolved.kind === "unknown") return { kind: "unknown" };
    emitted = resolved;
  }
  return emitted;
}

/**
 * @param {unknown[]} attributes
 * @param {Map<string, string>} bindings
 * @param {Set<string>} shadowed
 * @returns {string | undefined}
 */
function scriptTypeEssence(attributes, bindings, shadowed) {
  // HTML keeps the first emitted `type`. Walk spreads and attributes in order.
  for (const attr of attributes) {
    if (attr && typeof attr === "object" && attr.type === "JSXSpreadAttribute") {
      const fromSpread = typeFromSpread(attr, bindings, shadowed);
      if (fromSpread.kind === "unknown") return undefined;
      if (fromSpread.kind === "none" || fromSpread.kind === "omit") continue;
      return mimeEssence(fromSpread.value);
    }
    if (attrName(attr)?.toLowerCase() !== "type") continue;
    if (!attr || typeof attr !== "object") return "";
    const raw = "value" in attr ? attr.value : undefined;
    const isMarkupLiteral = raw && typeof raw === "object" && raw.type === "Literal";
    const resolved = resolvedTypeNode(raw, bindings, shadowed, Boolean(isMarkupLiteral));
    if (resolved.kind === "omit") continue;
    if (resolved.kind === "unknown") return undefined;
    return mimeEssence(resolved.value);
  }
  return "";
}

/** @param {string | undefined} essence */
export function isExecutableJsType(essence) {
  if (essence === undefined) return true;
  return JS_SCRIPT_TYPES.has(essence);
}

/**
 * @param {string} source
 * @param {"script" | "module"} sourceType
 */
function acornParses(source, sourceType) {
  try {
    acorn.parse(source, { ecmaVersion: "latest", sourceType });
    return true;
  } catch {
    return false;
  }
}

/**
 * Unknown MIME types are not proven classic scripts. Accept JS that parses
 * as either a classic script or a module; keep a single mode when known.
 *
 * @param {string | undefined} essence
 * @returns {"script" | "module" | "unknown"}
 */
function jsParseMode(essence) {
  if (essence === undefined) return "unknown";
  return essence === "module" ? "module" : "script";
}

/**
 * @param {string} source
 * @param {"script" | "module" | "unknown"} mode
 */
function parsesAsJavaScript(source, mode) {
  if (mode === "unknown") return acornParses(source, "script") || acornParses(source, "module");
  return acornParses(source, mode);
}

/**
 * @param {unknown} node
 * @param {Set<string>} shadowed
 * @param {(n: object, shadowed: Set<string>) => void} visit
 */
function walkAst(node, shadowed, visit) {
  if (node === null || typeof node !== "object") return;
  if ("type" in node && typeof node.type === "string") visit(node, shadowed);
  const isFn =
    "type" in node &&
    (node.type === "ArrowFunctionExpression" ||
      node.type === "FunctionExpression" ||
      node.type === "FunctionDeclaration");
  let nextShadowed = shadowed;
  if (isFn && "params" in node && Array.isArray(node.params)) {
    nextShadowed = new Set(shadowed);
    for (const param of node.params) collectBindingNames(param, nextShadowed);
  }
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const item of value) walkAst(item, nextShadowed, visit);
    } else {
      walkAst(value, nextShadowed, visit);
    }
  }
}

/** @param {unknown} program */
function programHasTypeScript(program) {
  if (!program) return false;
  let found = false;
  walkAst(program, new Set(), (node) => {
    if (typeof node.type === "string" && node.type.startsWith("TS")) found = true;
  });
  return found;
}

/**
 * @param {string} source
 * @returns {{ attrs: string, body: string, program: object | null, attributes: unknown[], bindings: Map<string, string>, shadowed: Set<string> }[]}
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
  /** @type {{ attrs: string, body: string, program: object | null, attributes: unknown[], bindings: Map<string, string>, shadowed: Set<string> }[]} */
  const tags = [];
  walkAst(ast, new Set(), (node, shadowed) => {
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
      shadowed,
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
  for (const { attrs, body, program, attributes, bindings, shadowed } of collectScripts(source)) {
    if (!isInlineScript(attrs)) continue;
    const essence = scriptTypeEssence(attributes, bindings, shadowed);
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
    if (!parsesAsJavaScript(trimmed, jsParseMode(essence))) {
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
