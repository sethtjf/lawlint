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

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkWranglerInput(errors, location, inputs) {
  if (!isPlainObject(inputs) || !("wranglerVersion" in inputs)) return;
  const value = inputs.wranglerVersion;
  if (typeof value !== "string" || !value.includes("${{")) {
    errors.push(
      `${location}: hardcoded \`wranglerVersion: ${JSON.stringify(value)}\` — read \`devDependencies.wrangler\` from apps/website/package.json instead of duplicating the pin.`,
    );
  }
}

export function checkWorkflowContent(rel, yamlText) {
  const errors = [];
  let doc;
  try {
    doc = Bun.YAML.parse(yamlText);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    errors.push(`${rel}: failed to parse workflow YAML: ${msg}`);
    return errors;
  }

  if (!isPlainObject(doc) || !isPlainObject(doc.jobs)) {
    return errors;
  }

  for (const [jobId, job] of Object.entries(doc.jobs)) {
    if (!isPlainObject(job)) continue;

    checkWranglerInput(errors, `${rel} (job ${jobId})`, job.with);

    if (!Array.isArray(job.steps)) continue;
    for (let idx = 0; idx < job.steps.length; idx++) {
      const step = job.steps[idx];
      if (!isPlainObject(step)) continue;
      const stepLabel =
        typeof step.name === "string" && step.name.trim().length > 0
          ? JSON.stringify(step.name)
          : `#${idx + 1}`;
      const location = `${rel} (job ${jobId}, step ${stepLabel})`;
      const inputs = isPlainObject(step.with) ? step.with : {};

      if (typeof step.uses === "string" && step.uses.startsWith("oven-sh/setup-bun@")) {
        const hasHardcoded = "bun-version" in inputs;
        if (hasHardcoded) {
          errors.push(
            `${location}: hardcoded \`bun-version\` in oven-sh/setup-bun — use \`bun-version-file: .bun-version\` so .bun-version stays the single source of truth.`,
          );
        }
        if (inputs["bun-version-file"] !== ".bun-version") {
          if (!hasHardcoded || "bun-version-file" in inputs) {
            errors.push(
              `${location}: oven-sh/setup-bun step must set \`bun-version-file: .bun-version\`.`,
            );
          }
        }
      }

      checkWranglerInput(errors, location, inputs);
    }
  }

  return errors;
}

function checkWorkflows(rootDir) {
  const errors = [];
  const workflowsDir = join(rootDir, ".github/workflows");
  const files = readdirSync(workflowsDir)
    .filter((file) => file.endsWith(".yml") || file.endsWith(".yaml"))
    .sort();

  for (const file of files) {
    const rel = `.github/workflows/${file}`;
    const yamlText = readFileSync(join(workflowsDir, file), "utf8");
    errors.push(...checkWorkflowContent(rel, yamlText));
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
