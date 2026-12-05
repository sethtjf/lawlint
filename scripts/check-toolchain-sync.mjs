#!/usr/bin/env bun
/**
 * Guard against toolchain version drift across manifests and GitHub workflows.
 *
 * Single sources of truth:
 *   - `.bun-version` -> root `package.json` (`packageManager`) and every
 *     `oven-sh/setup-bun` step (`bun-version-file: .bun-version`).
 *   - `apps/website/package.json` (`devDependencies.wrangler`, exact pin) ->
 *     no workflow may hardcode a literal `wranglerVersion`.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const SEMVER = /^\d+\.\d+\.\d+$/;

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function checkWorkflows(rootDir) {
  const errors = [];
  const workflowsDir = join(rootDir, ".github/workflows");
  const files = readdirSync(workflowsDir)
    .filter((file) => file.endsWith(".yml") || file.endsWith(".yaml"))
    .sort();

  for (const file of files) {
    const rel = `.github/workflows/${file}`;
    const lines = readFileSync(join(workflowsDir, file), "utf8").split("\n");

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      if (/uses:\s*oven-sh\/setup-bun@/.test(line)) {
        const stepIndent = line.search(/\S/);
        let sawVersionFile = false;
        let sawHardcoded = false;

        for (let j = i + 1; j < lines.length; j++) {
          const next = lines[j];
          if (next.trim() === "" || next.trimStart().startsWith("#")) continue;
          const indent = next.search(/\S/);
          if (indent <= stepIndent) break;

          if (/^\s*bun-version:\s*/.test(next)) {
            sawHardcoded = true;
            errors.push(
              `${rel}:${j + 1}: hardcoded \`bun-version\` in oven-sh/setup-bun — use \`bun-version-file: .bun-version\` so .bun-version stays the single source of truth.`,
            );
          }
          if (/^\s*bun-version-file:\s*['"]?\.bun-version['"]?\s*$/.test(next)) {
            sawVersionFile = true;
          }
        }

        if (!sawHardcoded && !sawVersionFile) {
          errors.push(
            `${rel}:${i + 1}: oven-sh/setup-bun step must set \`bun-version-file: .bun-version\`.`,
          );
        }
      }

      const wranglerMatch = line.match(/^\s*wranglerVersion:\s*(.+)$/);
      if (wranglerMatch) {
        const value = wranglerMatch[1].trim();
        if (!value.includes("${{")) {
          errors.push(
            `${rel}:${i + 1}: hardcoded \`wranglerVersion: ${value}\` — read \`devDependencies.wrangler\` from apps/website/package.json instead of duplicating the pin.`,
          );
        }
      }
    }
  }

  return errors;
}

export function checkToolchainSync(rootDir = process.cwd()) {
  const errors = [];

  const bunVersion = readFileSync(join(rootDir, ".bun-version"), "utf8").trim();
  if (!SEMVER.test(bunVersion)) {
    errors.push(
      `.bun-version: expected an exact X.Y.Z version, found ${JSON.stringify(bunVersion)}.`,
    );
  }

  const rootPkg = readJson(join(rootDir, "package.json"));
  const expectedPkgManager = `bun@${bunVersion}`;
  if (rootPkg.packageManager !== expectedPkgManager) {
    errors.push(
      `package.json: \`packageManager\` is ${JSON.stringify(rootPkg.packageManager)}, expected ${JSON.stringify(expectedPkgManager)} to match .bun-version.`,
    );
  }

  const websitePkg = readJson(join(rootDir, "apps/website/package.json"));
  const wrangler = websitePkg.devDependencies?.wrangler;
  if (typeof wrangler !== "string" || !SEMVER.test(wrangler)) {
    errors.push(
      `apps/website/package.json: \`devDependencies.wrangler\` must be an exact X.Y.Z pin (no ^ or ~), found ${JSON.stringify(wrangler)}.`,
    );
  }

  errors.push(...checkWorkflows(rootDir));
  return errors;
}

if (import.meta.main) {
  const errors = checkToolchainSync();
  if (errors.length > 0) {
    console.error("✖ toolchain version pins are out of sync:\n");
    for (const error of errors) console.error(`  - ${error}`);
    process.exit(1);
  }
  console.log("✔ toolchain version pins are in sync (.bun-version and apps/website/package.json).");
}
