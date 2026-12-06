import { describe, expect, test } from "bun:test";
import {
  extractScriptTags,
  forbiddenHits,
  isInlineScript,
  isModuleScript,
  scanAstroSource,
} from "./check-inline-scripts.mjs";

describe("isInlineScript", () => {
  test("matches define:vars and is:inline", () => {
    expect(isInlineScript(" is:inline define:vars={{ to }}>")).toBe(true);
    expect(isInlineScript(" is:inline")).toBe(true);
    expect(isInlineScript(" define:vars={{ to }}")).toBe(true);
    expect(isInlineScript("")).toBe(false);
  });
});

test("isModuleScript reads the type attribute", () => {
  expect(isModuleScript(' is:inline type="module"')).toBe(true);
  expect(isModuleScript(" is:inline type=module")).toBe(true);
  expect(isModuleScript(" is:inline")).toBe(false);
});

describe("forbiddenHits", () => {
  test("flags the download-page failure mode", () => {
    expect(forbiddenHits("document.querySelector<HTMLButtonElement>('#os')")).toEqual([
      "invalid-javascript",
    ]);
    expect(forbiddenHits("type UserAgentData = { platform: string };")).toEqual([
      "invalid-javascript",
    ]);
    expect(forbiddenHits("const nav = window.navigator as Navigator;")).toEqual([
      "invalid-javascript",
    ]);
  });

  test("flags type annotations", () => {
    expect(forbiddenHits("const target: string = to;")).toEqual(["invalid-javascript"]);
  });

  test("flags union type arguments on calls", () => {
    expect(
      forbiddenHits('document.querySelector<HTMLButtonElement | HTMLAnchorElement>("#os")'),
    ).toEqual(["invalid-javascript"]);
  });

  test("allows plain JavaScript, including the word type in a string", () => {
    expect(forbiddenHits("window.location.replace(to);")).toEqual([]);
    expect(forbiddenHits('console.info("Redirect type selected");')).toEqual([]);
    expect(forbiddenHits("if (width < 640 && height > 480) {}")).toEqual([]);
  });

  test("allows import and export in modules, not in classic scripts", () => {
    expect(forbiddenHits("export const ready = true;", "module")).toEqual([]);
    expect(forbiddenHits('import { ready } from "./ready.js";', "module")).toEqual([]);
    expect(forbiddenHits("export const ready = true;")).toEqual(["invalid-javascript"]);
  });

  test("still rejects TypeScript in a module", () => {
    expect(forbiddenHits("export const ready: boolean = true;", "module")).toEqual([
      "invalid-javascript",
    ]);
  });
});

test("extractScriptTags keeps define:vars comparisons inside the attribute", () => {
  const source = `
<script is:inline define:vars={{ to, isLong: to.length > 10 }}>
  window.location.replace(to);
</script>
`;
  expect(extractScriptTags(source)).toEqual([
    {
      attrs: "is:inline define:vars={{ to, isLong: to.length > 10 }}",
      body: "\n  window.location.replace(to);\n",
    },
  ]);
});

test("extractScriptTags keeps going after a template-literal apostrophe in define:vars", () => {
  const source = `
<p>İstanbul</p>
<script is:inline define:vars={{ label: \`You're being redirected\` }}>
  window.location.replace(to);
</script>
<script is:inline>
  const count: number = 1;
</script>
`;
  const tags = extractScriptTags(source);
  expect(tags).toHaveLength(2);
  expect(tags[1]?.body).toContain("const count: number = 1;");
  expect(scanAstroSource(source, "pages/tr.astro")).toEqual([
    { file: "pages/tr.astro", id: "invalid-javascript" },
  ]);
});

test("extractScriptTags keeps going after a regex with slashes in define:vars", () => {
  const source = `
<script is:inline define:vars={{ hasSlash: /\\//.test(to) }}>
  window.location.replace(to);
</script>
<script is:inline>
  const count: number = 1;
</script>
`;
  expect(extractScriptTags(source)).toHaveLength(2);
  expect(scanAstroSource(source, "pages/re.astro")).toEqual([
    { file: "pages/re.astro", id: "invalid-javascript" },
  ]);
});

test("scanAstroSource flags a mixed-case closer inside a JS string", () => {
  expect(
    scanAstroSource(`<script is:inline>console.log("</SCRIPT>")</script>`, "pages/close.astro"),
  ).toEqual([{ file: "pages/close.astro", id: "invalid-javascript" }]);
  expect(forbiddenHits('console.log("</SCRIPT>")')).toEqual(["invalid-javascript"]);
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
    { file: "pages/bad.astro", id: "invalid-javascript" },
  ]);
});

test("scanAstroSource allows a comparison inside define:vars", () => {
  const source = `
<script is:inline define:vars={{ to, isLong: to.length > 10 }}>
  window.location.replace(to);
</script>
`;
  expect(scanAstroSource(source, "pages/redirect.astro")).toEqual([]);
});

test("scanAstroSource allows inline modules and still rejects TypeScript", () => {
  expect(
    scanAstroSource(
      `<script is:inline type="module">export const ready = true;</script>`,
      "pages/mod.astro",
    ),
  ).toEqual([]);
  expect(
    scanAstroSource(
      `<script is:inline type="module">export const ready: boolean = true;</script>`,
      "pages/mod.astro",
    ),
  ).toEqual([{ file: "pages/mod.astro", id: "invalid-javascript" }]);
});

test("scanAstroSource skips JSON-LD data blocks, including expression and frontmatter types", () => {
  const json = '{"@context":"https://schema.org"}';
  expect(
    scanAstroSource(
      `<script is:inline type="application/ld+json">${json}</script>`,
      "pages/quoted-jsonld.astro",
    ),
  ).toEqual([]);
  expect(
    scanAstroSource(
      `<script is:inline type=application/ld+json>${json}</script>`,
      "pages/unquoted-jsonld.astro",
    ),
  ).toEqual([]);
  expect(
    scanAstroSource(
      `<script is:inline type={"application/ld+json"}>${json}</script>`,
      "pages/expr-jsonld.astro",
    ),
  ).toEqual([]);
  expect(
    scanAstroSource(
      `<script is:inline type={("application/ld+json")}>${json}</script>`,
      "pages/paren-jsonld.astro",
    ),
  ).toEqual([]);
  expect(
    scanAstroSource(
      `<script is:inline type={\`application/ld+json\`}>${json}</script>`,
      "pages/tpl-jsonld.astro",
    ),
  ).toEqual([]);
  expect(
    scanAstroSource(
      `---
const JSON_LD_TYPE = "application/ld+json";
---
<script is:inline type={JSON_LD_TYPE}>${json}</script>`,
      "pages/ident-jsonld.astro",
    ),
  ).toEqual([]);
});

test("scanAstroSource decodes markup MIME character references but not expression strings", () => {
  expect(
    scanAstroSource(
      `<script is:inline type="text&#47;javascript">const n: number = 1;</script>`,
      "pages/encoded-js.astro",
    ),
  ).toEqual([{ file: "pages/encoded-js.astro", id: "invalid-javascript" }]);
  expect(
    scanAstroSource(
      `<script is:inline type="text&#x2F;javascript">const n: number = 1;</script>`,
      "pages/hex-js.astro",
    ),
  ).toEqual([{ file: "pages/hex-js.astro", id: "invalid-javascript" }]);
  expect(
    scanAstroSource(
      `<script is:inline type="&#109;odule">const n: number = 1;</script>`,
      "pages/encoded-module.astro",
    ),
  ).toEqual([{ file: "pages/encoded-module.astro", id: "invalid-javascript" }]);
  expect(
    scanAstroSource(
      `<script is:inline type="text&sol;javascript">const n: number = 1;</script>`,
      "pages/named-js.astro",
    ),
  ).toEqual([{ file: "pages/named-js.astro", id: "invalid-javascript" }]);
  // Expression strings are HTML-escaped on render, so this is not a JS MIME type.
  expect(
    scanAstroSource(
      `<script is:inline type={"text&#47;javascript"}>const n: number = 1;</script>`,
      "pages/expr-encoded.astro",
    ),
  ).toEqual([]);
});

test("scanAstroSource does not resolve identifiers shadowed by enclosing params", () => {
  const json = '{"@context":"https://schema.org"}';
  expect(
    scanAstroSource(
      `---
const scriptType = "application/ld+json";
---
{["module"].map(scriptType => <script is:inline type={scriptType}>const n: number = 1;</script>)}`,
      "pages/shadowed.astro",
    ),
  ).toEqual([{ file: "pages/shadowed.astro", id: "invalid-javascript" }]);
  expect(
    scanAstroSource(
      `---
const scriptType = "module";
---
{[scriptType].map(scriptType => <script is:inline type={scriptType}>export const ready = true;</script>)}`,
      "pages/shadowed-module.astro",
    ),
  ).toEqual([]);
  expect(
    scanAstroSource(
      `---
const JSON_LD_TYPE = "application/ld+json";
---
{items.map(item => <script is:inline type={JSON_LD_TYPE}>${json}</script>)}`,
      "pages/unshadowed.astro",
    ),
  ).toEqual([]);
  expect(
    scanAstroSource(
      `---
const scriptType = "application/ld+json";
---
{items.map((item) => {
  const scriptType = "module";
  return <script is:inline {...{type: scriptType}}>const n: number = 1;</script>;
})}`,
      "pages/local-const.astro",
    ),
  ).toEqual([{ file: "pages/local-const.astro", id: "invalid-javascript" }]);
  expect(
    scanAstroSource(
      `{items.map((item) => {
  let mime = "application/ld+json";
  mime = "module";
  return <script is:inline type={mime}>const n: number = 1;</script>;
})}`,
      "pages/let-reassign.astro",
    ),
  ).toEqual([{ file: "pages/let-reassign.astro", id: "invalid-javascript" }]);
  expect(
    scanAstroSource(
      `{(() => {
  let mime;
  return <script is:inline {...{type: mime}} type="module">await Promise.resolve();</script>;
})()}`,
      "pages/let-uninitialized.astro",
    ),
  ).toEqual([]);
  expect(
    scanAstroSource(
      `{items.map((item) => {
  let mime = "application/ld+json";
  return <script is:inline type={mime}>${json}</script>;
})}`,
      "pages/let-stable-jsonld.astro",
    ),
  ).toEqual([]);
  expect(
    scanAstroSource(
      `{(() => {
  let mime = "text/javascript";
  return <script is:inline type={mime}>await Promise.resolve();</script>;
})()}`,
      "pages/let-stable-classic.astro",
    ),
  ).toEqual([{ file: "pages/let-stable-classic.astro", id: "invalid-javascript" }]);
  expect(
    scanAstroSource(
      `{(() => {
  let mime = "application/ld+json";
  function bump() { mime = "text/javascript"; }
  return <script is:inline type={mime}>const n: number = 1;</script>;
})()}`,
      "pages/let-nested-write.astro",
    ),
  ).toEqual([{ file: "pages/let-nested-write.astro", id: "invalid-javascript" }]);
  expect(
    scanAstroSource(
      `{(() => {
  let mime = "application/ld+json";
  function bump(mime) { mime = "text/javascript"; }
  return <script is:inline type={mime}>${json}</script>;
})()}`,
      "pages/let-nested-param.astro",
    ),
  ).toEqual([]);
  expect(
    scanAstroSource(
      `{(() => {
  let mime = "application/ld+json";
  for (const mime of ["text/javascript"]) {
    return <script is:inline type={mime}>const n: number = 1;</script>;
  }
})()}`,
      "pages/for-of-shadow.astro",
    ),
  ).toEqual([{ file: "pages/for-of-shadow.astro", id: "invalid-javascript" }]);
  expect(
    scanAstroSource(
      `{(() => {
  let mime = "application/ld+json";
  try {
    throw new Error("boom");
  } catch (mime) {
    return <script is:inline type={mime}>const n: number = 1;</script>;
  }
})()}`,
      "pages/catch-shadow.astro",
    ),
  ).toEqual([{ file: "pages/catch-shadow.astro", id: "invalid-javascript" }]);
  expect(
    scanAstroSource(
      `{(() => {
  var mime = "application/ld+json";
  for (var mime of ["text/javascript"]) {}
  return <script is:inline type={mime}>const n: number = 1;</script>;
})()}`,
      "pages/var-for-of-write.astro",
    ),
  ).toEqual([{ file: "pages/var-for-of-write.astro", id: "invalid-javascript" }]);
  expect(
    scanAstroSource(
      `{(() => {
  var mime = "application/ld+json";
  {
    var mime = "text/javascript";
  }
  return <script is:inline type={mime}>const n: number = 1;</script>;
})()}`,
      "pages/var-nested-redeclare.astro",
    ),
  ).toEqual([{ file: "pages/var-nested-redeclare.astro", id: "invalid-javascript" }]);
});

test("scanAstroSource treats a preceding spread type as unknown instead of skipping", () => {
  const json = '{"@context":"https://schema.org"}';
  expect(
    scanAstroSource(
      `<script is:inline {...{type: "module"}} type="application/ld+json">const n: number = 1;</script>`,
      "pages/spread-before.astro",
    ),
  ).toEqual([{ file: "pages/spread-before.astro", id: "invalid-javascript" }]);
  expect(
    scanAstroSource(
      `<script is:inline {...{id: "schema"}} type="application/ld+json">${json}</script>`,
      "pages/spread-id-only.astro",
    ),
  ).toEqual([]);
  expect(
    scanAstroSource(
      `<script is:inline {...{type: null}} type="application/ld+json">${json}</script>`,
      "pages/spread-null-type.astro",
    ),
  ).toEqual([]);
  // HTML keeps the first `type`, so a later spread does not override JSON-LD.
  expect(
    scanAstroSource(
      `<script is:inline type="application/ld+json" {...{extra: true}}>${json}</script>`,
      "pages/spread-after.astro",
    ),
  ).toEqual([]);
});

test("scanAstroSource uses a resolved spread type instead of unknown parse mode", () => {
  expect(
    scanAstroSource(
      `<script is:inline {...{type: "text/javascript"}} type="text/javascript">await Promise.resolve();</script>`,
      "pages/spread-classic-await.astro",
    ),
  ).toEqual([{ file: "pages/spread-classic-await.astro", id: "invalid-javascript" }]);
  expect(
    scanAstroSource(
      `<script is:inline {...{type: "module"}}>await Promise.resolve();</script>`,
      "pages/spread-module-await.astro",
    ),
  ).toEqual([]);
  expect(
    scanAstroSource(
      `<script is:inline type="module">with (globalThis) {}</script>`,
      "pages/module-with.astro",
    ),
  ).toEqual([{ file: "pages/module-with.astro", id: "invalid-javascript" }]);
  expect(
    scanAstroSource(
      `<script is:inline {...{type: "text/javascript", TYPE: "application/ld+json"}}>const n: number = 1;</script>`,
      "pages/spread-key-order.astro",
    ),
  ).toEqual([{ file: "pages/spread-key-order.astro", id: "invalid-javascript" }]);
  expect(
    scanAstroSource(
      `---
const inheritedType = null;
---
<script is:inline {...{type: inheritedType}} type="module">await Promise.resolve();</script>`,
      "pages/nullish-fallback.astro",
    ),
  ).toEqual([]);
  expect(
    scanAstroSource(
      `---
const inheritedType = "";
---
<script is:inline {...{type: inheritedType}} type="module">await Promise.resolve();</script>`,
      "pages/empty-string-masks.astro",
    ),
  ).toEqual([{ file: "pages/empty-string-masks.astro", id: "invalid-javascript" }]);
});

test("scanAstroSource still checks expression-valued module types and ignores data-type", () => {
  expect(
    scanAstroSource(
      `<script is:inline type={"module"}>const version: string = "1.0";</script>`,
      "pages/expr-module.astro",
    ),
  ).toEqual([{ file: "pages/expr-module.astro", id: "invalid-javascript" }]);
  expect(
    scanAstroSource(
      `<script is:inline data-type="config">const bad: string = "nope";</script>`,
      "pages/data-type.astro",
    ),
  ).toEqual([{ file: "pages/data-type.astro", id: "invalid-javascript" }]);
  expect(
    scanAstroSource(
      `<script type="module">const version: string = "1.0";</script>`,
      "pages/bundled-module.astro",
    ),
  ).toEqual([]);
});
