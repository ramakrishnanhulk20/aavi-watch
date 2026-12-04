// A FIX run checks for an open pull request on both branch forms, then takes the lease, and refuses when either stops it.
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
  throw new Error("onboard.lock test: no sh found");
}

const SH = findSh();
const fwd = (p: string) => p.replace(/\\/g, "/");

function tool(dir: string, name: string, body: string): void {
  const file = join(dir, name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

// curlBody decides the reply. It sees the request in "$*" and logs one line per call.
function setup(curlBody: string) {
  const root = mkdtempSync(join(tmpdir(), "onboard-lock-"));
  const fake = join(root, "bin");
  const home = join(root, "home");
  const calls = join(root, "calls");
  mkdirSync(fake);
  mkdirSync(home);
  mkdirSync(calls);
  const c = fwd(calls);
  tool(fake, "curl", `echo "$*" >> "${c}/curl.log"\ncat > /dev/null\n${curlBody}`);
  tool(fake, "python3", `case "$*" in\n  *dailycap.py*) cat "${c}/cap_out" 2>/dev/null || echo ok ;;\n  *lease.py*) [ -f "${c}/lease_held" ] && exit 1 ;;\nesac\nexit 0`);
  tool(fake, "kirocrew", `echo "$*" >> "${c}/kirocrew.log"\nif [ "$2" = add ]; then echo 'Added job: abc123 (n) [s]'; fi\nexit 0`);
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
  return { root, fake, home, calls, stateDir, script };
}

type Sandbox = ReturnType<typeof setup>;

function run(sb: Sandbox, args: string) {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^path$/i.test(k)) env[k] = v;
  const base = process.platform === "win32" ? dirname(SH) : (process.env.PATH ?? "/usr/bin:/bin");
  env.PATH = base;
  env.HOME = process.platform === "win32" ? fwd(sb.home) : sb.home;
  return spawnSync(SH, ["-c", `sh "${fwd(sb.script)}" ${args}`], { env, encoding: "utf8", timeout: 60_000 });
}

function log(sb: Sandbox, name: string): string[] {
  const file = join(sb.calls, `${name}.log`);
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
}

const CLEAN = `echo '[]'`;
const withSandbox = (curlBody: string, body: (sb: Sandbox) => void) => {
  const sb = setup(curlBody);
  try {
    body(sb);
  } finally {
    rmSync(sb.root, { recursive: true, force: true });
  }
};

describe("onboard.sh lease and open pull request check", () => {
  it("prints held and starts no job when the lease is held", () => {
    withSandbox(CLEAN, (sb) => {
      writeFileSync(join(sb.calls, "lease_held"), "");
      const r = run(sb, "FIX k");
      expect(r.status).toBe(1);
      expect(r.stdout.trim()).toBe("held");
      expect(log(sb, "kirocrew")).toEqual([]);
      expect(existsSync(join(sb.stateDir, "onboard-runs.jsonl"))).toBe(false);
    });
  });

  it("refuses when a link sits at the runs file and leaves its target alone", () => {
    withSandbox(CLEAN, (sb) => {
      mkdirSync(sb.stateDir);
      const decoy = join(sb.root, "decoy");
      writeFileSync(decoy, "keep");
      try {
        symlinkSync(decoy, join(sb.stateDir, "onboard-runs.jsonl"));
      } catch {
        return;
      }
      const r = run(sb, "FIX k");
      expect(r.status).toBe(1);
      expect(r.stderr.trim()).toBe("onboard: refused");
      expect(readFileSync(decoy, "utf8")).toBe("keep");
      expect(log(sb, "kirocrew")).toEqual([]);
    });
  });

  it("asks GitHub about crew/fix-<key> and crew/onboard-<key>, then starts the run", () => {
    withSandbox(CLEAN, (sb) => {
      const r = run(sb, "FIX k");
      expect(r.status).toBe(0);
      const heads = log(sb, "curl").map((l) => /head=ramakrishnanhulk20:crew\/([a-z]+-k)/.exec(l)?.[1]);
      expect(heads).toEqual(["onboard-k", "fix-k"]);
      expect(log(sb, "kirocrew").length).toBe(3);
    });
  });

  it.each([
    ["onboard-k", "crew/onboard-k"],
    ["fix-k", "crew/fix-k"],
  ])("refuses when %s has an open pull request", (_label, branch) => {
    withSandbox(`case "$*" in\n  *"${branch}"*) echo '[{"number":7}]' ;;\n  *) echo '[]' ;;\nesac`, (sb) => {
      const r = run(sb, "FIX k");
      expect(r.status).toBe(1);
      expect(r.stderr.trim()).toBe("onboard: refused open-pr");
      expect(log(sb, "kirocrew")).toEqual([]);
    });
  });

  it.each([
    ["curl fails", "exit 22"],
    ["reply is not a list", `echo '{"message":"Bad credentials"}'`],
    ["reply is empty", "true"],
  ])("refuses when the request fails: %s", (_label, body) => {
    withSandbox(body, (sb) => {
      const r = run(sb, "FIX k");
      expect(r.status).toBe(1);
      expect(r.stderr.trim()).toBe("onboard: refused github-unreachable");
      expect(log(sb, "kirocrew")).toEqual([]);
    });
  });

  it("refuses when the daily limit stops the run", () => {
    withSandbox(CLEAN, (sb) => {
      mkdirSync(sb.stateDir);
      const today = new Date().toISOString().slice(0, 10);
      writeFileSync(join(sb.stateDir, "onboard-runs.jsonl"), `{"at":"${today}T00:00:00Z"}\n`.repeat(3));
      writeFileSync(join(sb.calls, "cap_out"), "limit\n");
      const r = run(sb, "FIX k");
      expect(r.status).toBe(1);
      expect(r.stderr.trim()).toBe("onboard: refused daily-limit");
    });
  });

  it("creates no state folder for a bad key", () => {
    withSandbox(CLEAN, (sb) => {
      const r = run(sb, "FIX Bad-Key");
      expect(r.status).toBe(1);
      expect(r.stderr.trim()).toBe("onboard: refused bad-key");
      expect(existsSync(sb.stateDir)).toBe(false);
    });
  });
}, PROCESS_TEST_TIMEOUT);
