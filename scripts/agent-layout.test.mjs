import { expect, test } from "bun:test";
import { lstatSync, readFileSync, readlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

test("CLAUDE.md only imports AGENTS.md", () => {
  expect(readFileSync(join(ROOT, "CLAUDE.md"), "utf8").trim()).toBe("@AGENTS.md");
});

test("Cursor and Claude Code skills resolve to .agents/skills", () => {
  for (const rel of [".cursor/skills", ".claude/skills"]) {
    const path = join(ROOT, rel);
    expect(lstatSync(path).isSymbolicLink()).toBe(true);
    expect(readlinkSync(path)).toBe("../.agents/skills");
  }
});
