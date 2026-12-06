#!/usr/bin/env bun
/**
 * Astro `is:inline` / `define:vars` scripts are emitted verbatim. TypeScript
 * syntax in those bodies is a browser SyntaxError, and the script never runs.
 * This scan is the check that `bun run build` / `typecheck` cannot do.
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const FORBIDDEN = [
  { id: "querySelector-generic", re: /querySelector\s*</ },
  { id: "type-alias", re: /\btype\s+[A-Za-z_$]/ },
  { id: "interface", re: /\binterface\s+[A-Za-z_$]/ },
  { id: "as-type", re: /\bas\s+[A-Z]/ },
  { id: "satisfies", re: /\bsatisfies\s+/ },
  { id: "element-generic", re: /<[A-Z][A-Za-z0-9_]*Element\s*>/ },
];

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/g;

/** @param {string} attrs */
export function isInlineScript(attrs) {
  return /\bis:inline\b/.test(attrs) || /\bdefine:vars\b/.test(attrs);
}

/** @param {string} body */
export function forbiddenHits(body) {
  /** @type {string[]} */
  const hits = [];
  for (const { id, re } of FORBIDDEN) {
    if (re.test(body)) hits.push(id);
  }
  return hits;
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
  const name = abs.split("/").pop();
  if (name === "node_modules" || name === "dist" || name === ".blume" || name === "generated") {
    return;
  }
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
