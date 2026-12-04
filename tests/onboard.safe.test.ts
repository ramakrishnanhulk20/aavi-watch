// The onboard script keeps its runs file in the state folder and refuses a link on that path.
// Runs the real script with sh against fake curl, python3 and kirocrew. Its fixed paths are swapped in a temp copy.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
  throw new Error("onboard.safe test: no sh found");
}

const SH = findSh();
const fwd = (p: string) => p.replace(/\\/g, "/");

function tool(dir: string, name: string, body: string): void {
  const file = join(dir, name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

function setup() {
  const root = mkdtempSync(join(tmpdir(), "onboard-safe-"));
  const fake = join(root, "bin");
  const home = join(root, "home");
  mkdirSync(fake);
  mkdirSync(home);
  tool(fake, "curl", `cat > /dev/null\necho '[]'`);
  tool(fake, "python3", `case "$*" in\n  *dailycap.py*) echo ok ;;\nesac\nexit 0`);
  tool(fake, "kirocrew", `if [ "$2" = add ]; then echo 'Added job: abc123 (n) [s]'; fi\nexit 0`);
  const token = join(root, "token");
  writeFileSync(token, "fake-token-value\n");
  const stateDir = join(root, "state");
  const script = join(root, "onboard.sh");
  writeFileSync(
    script,
    pointToolsAt(scriptSource, fake)
      .replace(/^TOKEN_FILE=\/run\/aavi-bot\/token$/m, `TOKEN_FILE=${fwd(token)}`)
      .replace(/^STATE_DIR=.*$/m, `STATE_DIR=${fwd(stateDir)}`),
  );
  return { root, fake, home, stateDir, runsFile: join(stateDir, "onboard-runs.jsonl"), script };
}

function run(sb: ReturnType<typeof setup>) {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^path$/i.test(k)) env[k] = v;
  const base = process.platform === "win32" ? dirname(SH) : (process.env.PATH ?? "/usr/bin:/bin");
  env.PATH = base;
  env.HOME = process.platform === "win32" ? fwd(sb.home) : sb.home;
  return spawnSync(SH, ["-c", `sh "${fwd(sb.script)}" FIX k`], { env, encoding: "utf8", timeout: 60_000 });
}

function tryLink(target: string, path: string): boolean {
  try {
    symlinkSync(target, path);
    return true;
  } catch {
    return false;
  }
}

describe("onboard.sh state folder", () => {
  it("keeps the runs file in the state folder and not in data/", () => {
    const sb = setup();
    try {
      expect(scriptSource).toMatch(/^STATE_DIR=\/home\/ubuntu\/\.aavi-watch-state$/m);
      expect(scriptSource).toMatch(/^RUNS_FILE="\$STATE_DIR\/onboard-runs\.jsonl"$/m);
      const r = run(sb);
      expect(r.status).toBe(0);
      expect(readFileSync(sb.runsFile, "utf8")).toContain('"key":"k"');
    } finally {
      rmSync(sb.root, { recursive: true, force: true });
    }
  }, 60_000);

  it("refuses with the fixed word when the runs file is a link", () => {
    const sb = setup();
    try {
      mkdirSync(sb.stateDir);
      const decoy = join(sb.root, "decoy");
      writeFileSync(decoy, "");
      if (!tryLink(decoy, sb.runsFile)) return;
      const r = run(sb);
      expect(r.status).toBe(1);
      expect(r.stderr.trim()).toBe("onboard: refused");
      expect(r.stdout).toBe("");
      expect(readFileSync(decoy, "utf8")).toBe("");
    } finally {
      rmSync(sb.root, { recursive: true, force: true });
    }
  }, 60_000);

  it("refuses with the fixed word when the state folder is a link", () => {
    const sb = setup();
    try {
      const real = join(sb.root, "elsewhere");
      mkdirSync(real);
      if (!tryLink(real, sb.stateDir)) return;
      const r = run(sb);
      expect(r.status).toBe(1);
      expect(r.stderr.trim()).toBe("onboard: refused");
      expect(existsSync(join(real, "onboard-runs.jsonl"))).toBe(false);
    } finally {
      rmSync(sb.root, { recursive: true, force: true });
    }
  }, 60_000);

  it("refuses when the runs file is a folder", () => {
    const sb = setup();
    try {
      mkdirSync(sb.runsFile, { recursive: true });
      const r = run(sb);
      expect(r.status).toBe(1);
      expect(r.stderr.trim()).toBe("onboard: refused");
    } finally {
      rmSync(sb.root, { recursive: true, force: true });
    }
  }, 60_000);
}, PROCESS_TEST_TIMEOUT);
