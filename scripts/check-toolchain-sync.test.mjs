import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { checkToolchainSync, checkWorkflowContent } from "./check-toolchain-sync.mjs";

const REPO_ROOT = resolve(import.meta.dirname, "..");

describe("check-toolchain-sync", () => {
  test("accepts named setup-bun steps, reordered keys, and trailing comments", () => {
    const yaml = `
jobs:
  verify:
    steps:
      - name: Set up Bun
        uses: oven-sh/setup-bun@v2
        with:
          bun-version-file: .bun-version # pinned in repo root
      - with:
          bun-version-file: ".bun-version"
        uses: oven-sh/setup-bun@v2
        name: Reordered keys
`;
    expect(checkWorkflowContent(".github/workflows/ci.yml", yaml)).toEqual([]);
  });

  test("rejects hardcoded bun-version even with quoted keys or alongside bun-version-file", () => {
    const yaml = `
jobs:
  verify:
    steps:
      - name: Hardcoded Bun
        uses: oven-sh/setup-bun@v2
        with:
          "bun-version": "1.3.14"
      - uses: oven-sh/setup-bun@v2
        with:
          bun-version-file: .bun-version
          bun-version: 1.3.14
`;
    const errors = checkWorkflowContent(".github/workflows/ci.yml", yaml);
    expect(errors.length).toBe(2);
    expect(errors.every((e) => e.includes("hardcoded `bun-version`"))).toBe(true);
  });

  test("rejects setup-bun steps missing bun-version-file", () => {
    const yaml = `
jobs:
  verify:
    steps:
      - name: Missing version file
        uses: oven-sh/setup-bun@v2
`;
    const errors = checkWorkflowContent(".github/workflows/ci.yml", yaml);
    expect(errors.length).toBe(1);
    expect(errors[0]).toContain("bun-version-file: .bun-version");
  });

  test("catches quoted and unquoted hardcoded wranglerVersion pins", () => {
    const yaml = `
jobs:
  deploy:
    steps:
      - name: Deploy with quoted key
        uses: cloudflare/wrangler-action@v3
        with:
          "wranglerVersion": "4.123.0"
      - name: Deploy with single-quoted key
        uses: cloudflare/wrangler-action@v3
        with:
          'wranglerVersion': 4.149.0
      - name: Deploy reading from package.json
        uses: cloudflare/wrangler-action@v3
        with:
          wranglerVersion: \${{ steps.wrangler.outputs.version }}
`;
    const errors = checkWorkflowContent(".github/workflows/deploy.yml", yaml);
    expect(errors.length).toBe(2);
    expect(errors[0]).toContain("4.123.0");
    expect(errors[1]).toContain("4.149.0");
  });

  test("passes on the repository workflows and manifests", () => {
    expect(checkToolchainSync(REPO_ROOT)).toEqual([]);
  });
});
