// scripts/onboard.sh runs no git command, for ONBOARD and for FIX. A git function defined in the copy after its PATH line logs every call.
// The fake kirocrew, curl and python3 let the run reach job creation.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { pointToolsAt } from "./helpers/onboardCopy.js";
import { PROCESS_TEST_TIMEOUT } from "./helpers/timeout.js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const scriptSource = readFileSync(join(repoRoot, "scripts", "onboard.sh"), "utf8").replace(/\r\n/g, "\n");
const GIT_SH = "C:\\Program Files\\Git\\usr\\bin\\sh.exe";

function findSh(): string {
  const dirs = (process.env.PATH ?? process.env.Path ?? "").split(delimiter);
  const names = process.platform === "win32" ? ["sh.exe"] : ["sh"];
  for (const d of dirs) for (const n of names) if (d && existsSync(join(d, n))) return join(d, n);
  if (process.platform === "win32" && existsSync(GIT_SH)) return GIT_SH;
  throw new Error("onboard.nogit test: no sh found");
}

const SH = findSh();
const fwd = (p: string) => p.replace(/\\/g, "/");

function tool(dir: string, name: string, body: string): void {
  const file = join(dir, name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

function runWithFakeGit(args: string) {
  const root = mkdtempSync(join(tmpdir(), "onboard-nogit-"));
  try {
    const fake = join(root, "bin");
    const home = join(root, "home");
    mkdirSync(fake);
    mkdirSync(home);
    const gitLog = join(root, "git.log");
    tool(fake, "curl", `cat > /dev/null\necho '[]'`);
    tool(fake, "python3", `case "$*" in\n  *dailycap.py*) echo ok ;;\nesac\nexit 0`);
    tool(fake, "kirocrew", `if [ "$2" = add ]; then echo 'Added job: abc123 (n) [s]'; fi\nexit 0`);
    const token = join(root, "token");
    writeFileSync(token, "fake-token-value\n");
    const script = join(root, "onboard.sh");
    const copy = pointToolsAt(scriptSource, fake)
        .replace(/^TOKEN_FILE=\/run\/aavi-bot\/token$/m, `TOKEN_FILE=${fwd(token)}`)
        .replace(/^STATE_DIR=.*$/m, `STATE_DIR=${fwd(join(root, "state"))}`)
        .replace(/^PATH=\/usr\/bin:\/bin$/m, `$&\ngit() { echo "$*" >> "${fwd(gitLog)}"; }`);
    expect(copy).toContain("git() {");
    writeFileSync(script, copy);
    const env: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(process.env)) if (!/^path$/i.test(k)) env[k] = v;
    const base = process.platform === "win32" ? dirname(SH) : (process.env.PATH ?? "/usr/bin:/bin");
    env.PATH = base;
    env.HOME = process.platform === "win32" ? fwd(home) : home;
    const r = spawnSync(SH, ["-c", `sh "${fwd(script)}" ${args}`], { env, encoding: "utf8", timeout: 60_000 });
    const calls = existsSync(gitLog) ? readFileSync(gitLog, "utf8").split("\n").filter(Boolean) : [];
    return { status: r.status, stdout: r.stdout, calls };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("onboard.sh runs no git", () => {
  it.each([
    ["ONBOARD", "ONBOARD k https://example.org/lead"],
    ["FIX", "FIX k"],
  ])("reaches job creation for %s and leaves the git log empty", (_form, args) => {
    const r = runWithFakeGit(args);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("job: abc123");
    expect(r.calls).toEqual([]);
  });
}, PROCESS_TEST_TIMEOUT);
