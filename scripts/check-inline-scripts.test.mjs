import { describe, expect, test } from "bun:test";
import { forbiddenHits, isInlineScript, scanAstroSource } from "./check-inline-scripts.mjs";

describe("isInlineScript", () => {
  test("matches define:vars and is:inline", () => {
    expect(isInlineScript(" is:inline define:vars={{ to }}>")).toBe(true);
    expect(isInlineScript(" is:inline")).toBe(true);
    expect(isInlineScript(" define:vars={{ to }}")).toBe(true);
    expect(isInlineScript("")).toBe(false);
  });
});

describe("forbiddenHits", () => {
  test("flags the download-page failure mode", () => {
    expect(forbiddenHits("document.querySelector<HTMLButtonElement>('#os')")).toEqual([
      "querySelector-generic",
      "element-generic",
    ]);
    expect(forbiddenHits("type UserAgentData = { platform: string };")).toEqual(["type-alias"]);
    expect(forbiddenHits("const nav = window.navigator as Navigator;")).toEqual(["as-type"]);
  });

  test("allows plain JavaScript", () => {
    expect(forbiddenHits("window.location.replace(to);")).toEqual([]);
  });
});

test("scanAstroSource ignores processed (non-inline) scripts", () => {
  const source = `
---
const to = "/docs";
---
<script>
  type UserAgentData = { platform: string };
</script>
<script is:inline define:vars={{ to }}>
  window.location.replace(to);
</script>
`;
  expect(scanAstroSource(source, "pages/ok.astro")).toEqual([]);
});

test("scanAstroSource flags TypeScript in define:vars", () => {
  const source = `
<script is:inline define:vars={{ to }}>
  const el = document.querySelector<HTMLElement>("#root");
</script>
`;
  expect(scanAstroSource(source, "pages/bad.astro")).toEqual([
    { file: "pages/bad.astro", id: "querySelector-generic" },
    { file: "pages/bad.astro", id: "element-generic" },
  ]);
});
