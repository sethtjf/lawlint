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
  return undefined;
}

/**
 * @typedef {{ kind: "value", value: string } | { kind: "omit" } | { kind: "unknown" }} Binding
 */

/** @param {unknown} program @returns {Map<string, Binding>} */
function frontmatterConstStrings(program) {
  /** @type {Map<string, Binding>} */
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
      const init = "init" in decl ? decl.init : undefined;
      const current = unwrapExpr(init);
      /** @type {Binding | undefined} */
      let binding;
      if (
        current &&
        typeof current === "object" &&
        current.type === "Literal" &&
        current.value === null
      ) {
        binding = { kind: "omit" };
      } else if (
        current &&
        typeof current === "object" &&
        current.type === "Identifier" &&
        current.name === "undefined"
      ) {
        binding = { kind: "omit" };
      } else {
        const value = staticString(init);
        if (value !== undefined) binding = { kind: "value", value };
      }
      if (binding === undefined || bindings.has(id.name)) {
        bindings.delete(id.name);
        continue;
      }
      bindings.set(id.name, binding);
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
 * @param {Map<string, Binding>} bindings
 * @param {boolean} decodeHtml
 * @returns {Binding}
 */
function resolvedTypeNode(node, bindings, decodeHtml) {
  if (node === null || node === undefined) return { kind: "value", value: "" };
  const current = unwrapExpr(node);
  if (
    current &&
    typeof current === "object" &&
    current.type === "Identifier" &&
    typeof current.name === "string"
  ) {
    const bound = bindings.get(current.name);
    if (bound) return bound;
    if (current.name === "undefined") return { kind: "omit" };
    return { kind: "unknown" };
  }
  if (
    current &&
    typeof current === "object" &&
    current.type === "Literal" &&
    current.value === null
  ) {
    return { kind: "omit" };
  }
  const value = staticString(node, { decodeHtml });
  if (value === undefined) return { kind: "unknown" };
  return { kind: "value", value };
}

/**
 * First `type` this spread emits, if it can be decided statically. Exact
 * duplicate keys keep insertion order and the last value. Case variants are
 * distinct keys; HTML keeps the first emitted `type`.
 *
 * @param {unknown} attr
 * @param {Map<string, Binding>} bindings
 * @returns {{ kind: "none" } | Binding}
 */
function typeFromSpread(attr, bindings) {
  if (!attr || typeof attr !== "object" || attr.type !== "JSXSpreadAttribute") {
    return { kind: "none" };
  }
  const arg = unwrapExpr("argument" in attr ? attr.argument : undefined);
  if (!arg || typeof arg !== "object" || arg.type !== "ObjectExpression") {
    return { kind: "unknown" };
  }
  if (!Array.isArray(arg.properties)) return { kind: "unknown" };
  /** @type {Map<string, unknown>} */
  const byExactKey = new Map();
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
    byExactKey.set(name, prop);
  }
  for (const [name, prop] of byExactKey) {
    if (name.toLowerCase() !== "type") continue;
    const resolved = resolvedTypeNode(
      prop && typeof prop === "object" && "value" in prop ? prop.value : undefined,
      bindings,
      false,
    );
    if (resolved.kind === "unknown") return { kind: "unknown" };
    if (resolved.kind === "omit") continue;
    return resolved;
  }
  return { kind: "none" };
}

/**
 * @param {unknown[]} attributes
 * @param {Map<string, Binding>} bindings
 * @returns {string | undefined}
 */
function scriptTypeEssence(attributes, bindings) {
  // HTML keeps the first emitted `type`. Walk spreads and attributes in order.
  for (const attr of attributes) {
    if (attr && typeof attr === "object" && attr.type === "JSXSpreadAttribute") {
      const fromSpread = typeFromSpread(attr, bindings);
      if (fromSpread.kind === "unknown") return undefined;
      if (fromSpread.kind === "none" || fromSpread.kind === "omit") continue;
      return mimeEssence(fromSpread.value);
    }
    if (attrName(attr)?.toLowerCase() !== "type") continue;
    if (!attr || typeof attr !== "object") return "";
    const raw = "value" in attr ? attr.value : undefined;
    const isMarkupLiteral = raw && typeof raw === "object" && raw.type === "Literal";
    const resolved = resolvedTypeNode(raw, bindings, Boolean(isMarkupLiteral));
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

/** @param {unknown} stmt @param {Set<string>} names */
function addDeclaredNames(stmt, names) {
  if (!stmt || typeof stmt !== "object" || !("type" in stmt)) return;
  if (stmt.type === "VariableDeclaration") {
    if (stmt.kind === "var") return;
    const declarations = "declarations" in stmt ? stmt.declarations : null;
    if (!Array.isArray(declarations)) return;
    for (const decl of declarations) {
      if (decl && typeof decl === "object") {
        collectBindingNames("id" in decl ? decl.id : undefined, names);
      }
    }
    return;
  }
  if ((stmt.type === "FunctionDeclaration" || stmt.type === "ClassDeclaration") && "id" in stmt) {
    collectBindingNames(stmt.id, names);
  }
}

/** @param {unknown} header @returns {Set<string>} */
function variableDeclarationNames(header) {
  const names = new Set();
  if (!header || typeof header !== "object" || header.type !== "VariableDeclaration") {
    return names;
  }
  const declarations = "declarations" in header ? header.declarations : null;
  if (!Array.isArray(declarations)) return names;
  for (const decl of declarations) {
    if (decl && typeof decl === "object") {
      collectBindingNames("id" in decl ? decl.id : undefined, names);
    }
  }
  return names;
}

/** @param {Map<string, Binding>} bindings @param {Set<string>} names */
function maskBindings(bindings, names) {
  if (names.size === 0) return bindings;
  const next = new Map(bindings);
  for (const name of names) next.set(name, { kind: "unknown" });
  return next;
}

/**
 * Names assigned in `node` that are not shadowed by a nested binding.
 * `shadowThisBlock` is false for the block whose own `let`/`var` we are
 * classifying: writes to those names must be visible. Nested blocks and
 * functions still hide their own declarations. `var` initializers are
 * counted separately because they write the function-scoped binding.
 *
 * @param {unknown} node
 * @param {Set<string>} written
 * @param {Set<string>} shadowed
 * @param {boolean} [shadowThisBlock]
 * @param {Map<string, number>} [varInitCount]
 */
function collectWrites(node, written, shadowed, shadowThisBlock = true, varInitCount = new Map()) {
  if (node === null || typeof node !== "object" || !("type" in node)) return;
  const isFn =
    node.type === "ArrowFunctionExpression" ||
    node.type === "FunctionExpression" ||
    node.type === "FunctionDeclaration";
  if (isFn) {
    const next = new Set(shadowed);
    if ("id" in node) collectBindingNames(node.id, next);
    const params = "params" in node && Array.isArray(node.params) ? node.params : [];
    for (const param of params) collectBindingNames(param, next);
    for (const param of params) collectWrites(param, written, next, true, varInitCount);
    collectWrites("body" in node ? node.body : undefined, written, next, true, varInitCount);
    return;
  }
  if (node.type === "BlockStatement" && "body" in node && Array.isArray(node.body)) {
    const next = new Set(shadowed);
    if (shadowThisBlock) {
      for (const stmt of node.body) addDeclaredNames(stmt, next);
    }
    for (const stmt of node.body) collectWrites(stmt, written, next, true, varInitCount);
    return;
  }
  if (node.type === "CatchClause") {
    const next = new Set(shadowed);
    collectBindingNames("param" in node ? node.param : undefined, next);
    collectWrites("body" in node ? node.body : undefined, written, next, true, varInitCount);
    return;
  }
  if (
    node.type === "ForStatement" ||
    node.type === "ForInStatement" ||
    node.type === "ForOfStatement"
  ) {
    const next = new Set(shadowed);
    const header = node.type === "ForStatement" ? node.init : node.left;
    if (header && typeof header === "object" && header.type === "VariableDeclaration") {
      addDeclaredNames(header, next);
      if (header.kind === "var" && node.type !== "ForStatement") {
        for (const name of variableDeclarationNames(header)) {
          if (!shadowed.has(name)) written.add(name);
        }
      }
    } else {
      const names = new Set();
      collectBindingNames(header, names);
      for (const name of names) {
        if (!shadowed.has(name)) written.add(name);
      }
    }
    for (const value of Object.values(node)) {
      if (value === header) continue;
      collectWrites(value, written, next, true, varInitCount);
    }
    collectWrites(header, written, next, true, varInitCount);
    return;
  }
  if (node.type === "VariableDeclaration" && node.kind === "var") {
    const declarations = "declarations" in node ? node.declarations : null;
    if (Array.isArray(declarations)) {
      for (const decl of declarations) {
        if (!decl || typeof decl !== "object") continue;
        if (!("init" in decl) || decl.init == null) continue;
        const names = new Set();
        collectBindingNames("id" in decl ? decl.id : undefined, names);
        for (const name of names) {
          if (shadowed.has(name)) continue;
          varInitCount.set(name, (varInitCount.get(name) ?? 0) + 1);
        }
      }
    }
  }
  if (node.type === "AssignmentExpression" && "left" in node) {
    const names = new Set();
    collectBindingNames(node.left, names);
    for (const name of names) {
      if (!shadowed.has(name)) written.add(name);
    }
  }
  if (node.type === "UpdateExpression" && "argument" in node) {
    const names = new Set();
    collectBindingNames(node.argument, names);
    for (const name of names) {
      if (!shadowed.has(name)) written.add(name);
    }
  }
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const item of value) collectWrites(item, written, shadowed, true, varInitCount);
    } else {
      collectWrites(value, written, shadowed, true, varInitCount);
    }
  }
}

/**
 * @param {unknown} stmt
 * @param {Map<string, Binding>} bindings
 * @param {Set<string>} written
 * @param {Map<string, number>} varInitCount
 */
function applyVarDecl(stmt, bindings, written, varInitCount) {
  if (!stmt || typeof stmt !== "object" || stmt.type !== "VariableDeclaration") return;
  const declarations = "declarations" in stmt ? stmt.declarations : null;
  if (!Array.isArray(declarations)) return;
  const immutable = stmt.kind === "const";
  for (const decl of declarations) {
    if (!decl || typeof decl !== "object") continue;
    const names = new Set();
    collectBindingNames("id" in decl ? decl.id : undefined, names);
    const id = "id" in decl ? decl.id : undefined;
    const init = "init" in decl ? decl.init : undefined;
    const identifier = names.size === 1 && id && typeof id === "object" && id.type === "Identifier";
    const ownVarInit = stmt.kind === "var" && init != null ? 1 : 0;
    const reassigned =
      !immutable &&
      identifier &&
      typeof id.name === "string" &&
      (written.has(id.name) || (varInitCount.get(id.name) ?? 0) > ownVarInit);
    /** @type {Binding} */
    const binding =
      identifier && init != null && !reassigned
        ? resolvedTypeNode(init, bindings, false)
        : { kind: "unknown" };
    for (const name of names) bindings.set(name, binding);
  }
}

/**
 * @param {unknown} node
 * @param {Map<string, Binding>} bindings
 * @param {(n: object, bindings: Map<string, Binding>) => void} visit
 */
function walkAst(node, bindings, visit) {
  if (node === null || typeof node !== "object") return;
  if ("type" in node && typeof node.type === "string") visit(node, bindings);
  const isFn =
    "type" in node &&
    (node.type === "ArrowFunctionExpression" ||
      node.type === "FunctionExpression" ||
      node.type === "FunctionDeclaration");
  let childBindings = bindings;
  if (isFn && "params" in node && Array.isArray(node.params)) {
    childBindings = new Map(bindings);
    for (const param of node.params) {
      const names = new Set();
      collectBindingNames(param, names);
      for (const name of names) childBindings.set(name, { kind: "unknown" });
    }
  }
  if (
    "type" in node &&
    node.type === "BlockStatement" &&
    "body" in node &&
    Array.isArray(node.body)
  ) {
    const blockBindings = childBindings === bindings ? new Map(bindings) : childBindings;
    const written = new Set();
    const varInitCount = new Map();
    collectWrites(node, written, new Set(), false, varInitCount);
    for (const stmt of node.body) {
      walkAst(stmt, blockBindings, visit);
      applyVarDecl(stmt, blockBindings, written, varInitCount);
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "body") continue;
      if (Array.isArray(value)) {
        for (const item of value) walkAst(item, blockBindings, visit);
      } else {
        walkAst(value, blockBindings, visit);
      }
    }
    return;
  }
  if ("type" in node && node.type === "CatchClause") {
    const names = new Set();
    collectBindingNames("param" in node ? node.param : undefined, names);
    const caughtBindings = maskBindings(childBindings, names);
    walkAst("body" in node ? node.body : undefined, caughtBindings, visit);
    return;
  }
  if (
    "type" in node &&
    (node.type === "ForStatement" ||
      node.type === "ForInStatement" ||
      node.type === "ForOfStatement")
  ) {
    const header = node.type === "ForStatement" ? node.init : node.left;
    const loopBindings = maskBindings(childBindings, variableDeclarationNames(header));
    for (const [key, value] of Object.entries(node)) {
      const scope = key === "body" ? loopBindings : childBindings;
      if (Array.isArray(value)) {
        for (const item of value) walkAst(item, scope, visit);
      } else {
        walkAst(value, scope, visit);
      }
    }
    return;
  }
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const item of value) walkAst(item, childBindings, visit);
    } else {
      walkAst(value, childBindings, visit);
    }
  }
}

/** @param {unknown} program */
function programHasTypeScript(program) {
  if (!program) return false;
  let found = false;
  walkAst(program, new Map(), (node) => {
    if (typeof node.type === "string" && node.type.startsWith("TS")) found = true;
  });
  return found;
}

/**
 * @param {string} source
 * @returns {{ attrs: string, body: string, program: object | null, attributes: unknown[], bindings: Map<string, Binding> }[]}
 */
function collectScripts(source) {
  const { ast } = parse(source);
  const frontmatter =
    ast && typeof ast === "object" && "frontmatter" in ast ? ast.frontmatter : null;
  const frontmatterProgram =
    frontmatter && typeof frontmatter === "object" && "program" in frontmatter
      ? frontmatter.program
      : null;
  const rootBindings = frontmatterConstStrings(frontmatterProgram);
  /** @type {{ attrs: string, body: string, program: object | null, attributes: unknown[], bindings: Map<string, Binding> }[]} */
  const tags = [];
  walkAst(ast, rootBindings, (node, bindings) => {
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
      bindings: new Map(bindings),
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
