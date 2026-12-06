import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  collectSourceFiles,
  countCommentsInSource,
  isCountedComment,
  lastPathSegment,
} from "./check-comment-budget.mjs";

describe("isCountedComment", () => {
  test("counts ordinary line comments", () => {
    expect(isCountedComment("  // restates the next line")).toBe(true);
  });

  test("skips biome and TypeScript suppressions", () => {
    expect(
      isCountedComment("  // biome-ignore lint/security/noDangerouslySetInnerHtml: escaped"),
    ).toBe(false);
    expect(isCountedComment("// ts-expect-error -- rust parity")).toBe(false);
    expect(isCountedComment("  // @ts-ignore legacy")).toBe(false);
  });

  test("skips non-comments", () => {
    expect(isCountedComment("const url = 'https://example.com';")).toBe(false);
    expect(isCountedComment("  /** JSDoc stays. */")).toBe(false);
  });
});

test("lastPathSegment accepts both slash styles", () => {
  expect(lastPathSegment("/repo/packages/core/src/generated")).toBe("generated");
  expect(lastPathSegment("C:\\repo\\packages\\core\\src\\generated")).toBe("generated");
});

test("collectSourceFiles skips generated even when that directory has comments", () => {
  const root = mkdtempSync(join(tmpdir(), "lawlint-comments-"));
  mkdirSync(join(root, "packages/core/src/generated"), { recursive: true });
  writeFileSync(join(root, "packages/core/src/keep.ts"), "// why\nexport const x = 1;\n");
  writeFileSync(
    join(root, "packages/core/src/generated/builtin.ts"),
    "// Generated — do not edit.\n// embedded like include_dir!\nexport const BUILTIN_FILES = {};\n",
  );
  const files = collectSourceFiles(root).map((file) => file.slice(root.length));
  expect(files.some((file) => file.includes("keep.ts"))).toBe(true);
  expect(files.some((file) => file.includes("generated"))).toBe(false);
});

test("countCommentsInSource ignores JSDoc and suppressions", () => {
  const source = `/**
 * Public API.
 */
export function f() {
  // why: UTF-8 offsets
  return 1; // trailing comments on code lines are not whole-line
}
// biome-ignore lint/style/useConst: demo
`;
  expect(countCommentsInSource(source)).toBe(1);
});
