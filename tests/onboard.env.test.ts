// scripts/onboard.sh runs as ubuntu outside the Sandbox. It must find no tool through PATH and read no .curlrc.
// Fake curl, python3 and kirocrew sit first on PATH and a .curlrc sits in HOME. A copy of the script points its
// absolute tool paths at a second set of fakes. None of the first set may run, and curl's first argument is -q.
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
  throw new Error("onboard.env test: no sh found");
}

const SH = findSh();
const fwd = (p: string) => p.replace(/\\/g, "/");

function tool(dir: string, name: string, body: string): void {
  const file = join(dir, name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

function runWithDecoys(args: string) {
  const root = mkdtempSync(join(tmpdir(), "onboard-env-"));
  try {
    const decoy = join(root, "decoy");
    const fake = join(root, "bin");
    const home = join(root, "home");
    const hits = join(root, "decoy-hits");
    const calls = join(root, "curl-calls");
    for (const d of [decoy, fake, home]) mkdirSync(d);
    for (const name of ["curl", "python3", "kirocrew"]) {
      tool(decoy, name, `echo ${name} >> "${fwd(hits)}"\nexit 0`);
    }
    writeFileSync(join(home, ".curlrc"), 'header = "X-Planted: yes"\n');
    tool(fake, "curl", `echo "$1" >> "${fwd(calls)}"\ncat > /dev/null\necho '[]'`);
    tool(fake, "python3", `case "$*" in\n  *dailycap.py*) echo ok ;;\nesac\nexit 0`);
    tool(fake, "kirocrew", `if [ "$2" = add ]; then echo 'Added job: abc123 (n) [s]'; fi\nexit 0`);
    const token = join(root, "token");
    writeFileSync(token, "fake-token-value\n");
    const script = join(root, "onboard.sh");
    writeFileSync(
      script,
      pointToolsAt(scriptSource, fake)
        .replace(/^TOKEN_FILE=\/run\/aavi-bot\/token$/m, `TOKEN_FILE=${fwd(token)}`)
        .replace(/^STATE_DIR=.*$/m, `STATE_DIR=${fwd(join(root, "state"))}`),
    );
    const env: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(process.env)) if (!/^path$/i.test(k)) env[k] = v;
    const base = process.platform === "win32" ? dirname(SH) : (process.env.PATH ?? "/usr/bin:/bin");
    env.PATH = [decoy, base].join(delimiter);
    env.HOME = process.platform === "win32" ? fwd(home) : home;
    const r = spawnSync(SH, ["-c", `sh "${fwd(script)}" ${args}`], { env, encoding: "utf8", timeout: 60_000 });
    const read = (f: string) => (existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean) : []);
    return { status: r.status, stdout: r.stdout, decoyHits: read(hits), curlFirstArgs: read(calls) };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("onboard.sh takes nothing from a place the Sandbox can write", () => {
  it.each([
    ["ONBOARD", "ONBOARD k https://example.org/lead"],
    ["FIX", "FIX k"],
  ])("runs no tool found on PATH and calls curl with -q first for %s", (_form, args) => {
    const r = runWithDecoys(args);
    expect(r.decoyHits).toEqual([]);
    expect(r.curlFirstArgs).toEqual(["-q", "-q"]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("job: abc123");
  });
}, PROCESS_TEST_TIMEOUT);
