// Does not cover: the meaning of each header's text, non-test helper files, or files outside tests/.
// It only checks that each *.test.ts file opens with a 1 to 3 line comment block before any import.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const testsDir = dirname(fileURLToPath(import.meta.url));

function findTestFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...findTestFiles(full));
    else if (entry.isFile() && entry.name.endsWith(".test.ts")) found.push(full);
  }
  return found.sort();
}

/** Returns null when the header is valid, otherwise a reason. */
function checkHeader(source: string): string | null {
  const lines = source.replace(/^\uFEFF/, "").split(/\r?\n/);
  const first = lines[0].trimStart();
  if (first.startsWith("//")) {
    let count = 0;
    while (count < lines.length && lines[count].trimStart().startsWith("//")) count++;
    if (count > 3) return `comment block has ${count} lines, expected 1 to 3`;
    const text = lines
      .slice(0, count)
      .map((l) => l.trimStart().replace(/^\/\/+/, "").trim())
      .join("");
    return text.length > 0 ? null : "comment block has no text";
  }
  if (first.startsWith("/*")) {
    const end = lines.findIndex((l) => l.includes("*/"));
    if (end === -1) return "block comment is never closed";
    const count = end + 1;
    if (count > 3) return `comment block has ${count} lines, expected 1 to 3`;
    const text = lines
      .slice(0, count)
      .join("\n")
      .replace(/^\s*\/\*+/, "")
      .replace(/\*+\/[\s\S]*$/, "")
      .replace(/^\s*\*+/gm, "")
      .trim();
    return text.length > 0 ? null : "comment block has no text";
  }
  return "file does not begin with a comment block";
}

const files = findTestFiles(testsDir);

describe("test file headers", () => {
  it("finds test files, including this one", () => {
    const names = files.map((f) => relative(testsDir, f).replace(/\\/g, "/"));
    expect(names).toContain("headers.test.ts");
  });

  for (const file of files) {
    const name = relative(testsDir, file).replace(/\\/g, "/");
    it(`${name} begins with a 1 to 3 line non-empty comment block`, () => {
      const problem = checkHeader(readFileSync(file, "utf8"));
      expect(problem, `tests/${name}: ${problem}`).toBeNull();
    });
  }
});
