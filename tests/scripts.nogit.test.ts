// No script under scripts/ or ops/ runs git: it would run hooks and config from a folder the agent can write.
// Comments are stripped first, so a comment or a doc may still name git.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const SKIP_DIRS = new Set(["node_modules", "__pycache__"]);
const SKIP_EXT = new Set([".md", ".json", ".pyc"]);

function listFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) found.push(...listFiles(full));
    } else if (entry.isFile() && !SKIP_EXT.has(extname(entry.name))) found.push(full);
  }
  return found.sort();
}

const files = [...listFiles(join(repoRoot, "scripts")), ...listFiles(join(repoRoot, "ops"))];

function stripBlockComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
}

function codeLines(file: string): string[] {
  const raw = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  const slashStyle = [".mjs", ".js", ".ts"].includes(extname(file)) || extname(file) === "";
  const text = slashStyle ? stripBlockComments(raw) : raw;
  const lines = text.split("\n");
  return lines.filter((l) => {
    const t = l.trimStart();
    return slashStyle ? !t.startsWith("//") : !t.startsWith("#");
  });
}

const COMMAND_GIT = /(^|[;&|]|\$\(|`|\bthen\b|\bdo\b|\belse\b|\bif\b|!)\s*(\/\S*\/)?git(\s|$)/;
const UNIT_GIT = /^\s*Exec\w*=[-@+!:]*(\/\S*\/)?git(\s|$)/;
const QUOTED_GIT = /["']git["']/;

function problems(file: string): string[] {
  const ext = extname(file);
  const out: string[] = [];
  for (const line of codeLines(file)) {
    if (COMMAND_GIT.test(line) && ![".mjs", ".js", ".ts"].includes(ext)) out.push(line.trim());
    else if (UNIT_GIT.test(line)) out.push(line.trim());
    else if ([".mjs", ".js", ".py"].includes(ext) || ext === "") {
      if (QUOTED_GIT.test(line)) out.push(line.trim());
    }
  }
  return out;
}

describe("scripts and ops hold no git command", () => {
  it("finds the onboard script and the ops scripts", () => {
    const names = files.map((f) => relative(repoRoot, f).replace(/\\/g, "/"));
    expect(names).toContain("scripts/onboard.sh");
    expect(names).toContain("ops/census-push/install.sh");
  });

  for (const file of files) {
    const name = relative(repoRoot, file).replace(/\\/g, "/");
    it(`${name} runs no git`, () => {
      expect(problems(file), name).toEqual([]);
    });
  }

  it("the scan catches a git command after each separator", () => {
    for (const line of ['git -C "$X" fetch', "a && git fetch", "a; git fetch", "a || git fetch", "a | git fetch", 'x=$(git rev-parse HEAD)']) {
      expect(COMMAND_GIT.test(line), line).toBe(true);
    }
    expect(COMMAND_GIT.test('echo "git is not run here"')).toBe(false);
    expect(UNIT_GIT.test("ExecStart=/usr/bin/git fetch")).toBe(true);
    expect(QUOTED_GIT.test('spawn("git", ["fetch"])')).toBe(true);
  });
});
