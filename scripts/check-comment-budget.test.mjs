import { describe, expect, test } from "bun:test";
import { countCommentsInSource, isCountedComment } from "./check-comment-budget.mjs";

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
