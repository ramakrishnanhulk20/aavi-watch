// Property 6: scripts/onboard.sh refuses bad keys, open PRs and a 4th run in a day, and builds one exact command.
// Runs the real script with sh against fake curl, git and kirocrew executables. The script's two fixed paths are swapped in a temp copy.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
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
  throw new Error("onboard.script test: no sh found on PATH or at the Git for Windows location");
}

const SH = findSh();
const fwd = (p: string) => p.replace(/\\/g, "/");

const KEY_PATTERN = /^[a-z][a-z0-9]{0,31}$/;
const GOOD_ID = "abc123";
const READ_FIRST =
  "/home/ubuntu/.kiro/crew/apps/aavi-watch/skills/onboard-city/SKILL.md Read this file first, then follow it.";
const FETCH_FIRST = "Before anything else, run git fetch origin main and start your work from origin/main.";
const CLONE_PATH = "/home/ubuntu/aavi-onboard";
const TODAY = () => new Date().toISOString().slice(0, 10);

function writeTool(dir: string, name: string, body: string): void {
  const file = join(dir, name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

// The fake answers the daily-cap call from files in the state folder (default: ok, exit 0).
// Any other python3 call, the lease write, succeeds quietly.
function capPython(f: string): string {
  return `case "$*" in\n  *dailycap.py*)\n    if [ -f "${f}/cap_out" ]; then cat "${f}/cap_out"; else echo ok; fi\n    if [ -f "${f}/cap_code" ]; then exit "$(cat "${f}/cap_code")"; fi\n    exit 0 ;;\n  *lease.py*) [ -f "${f}/lease_held" ] && exit 1 ;;\nesac\nexit 0`;
}

interface Sandbox {
  root: string;
  fake: string;
  home: string;
  script: string;
  runsFile: string;
}

function makeSandbox(openPrefix: string, priorToday: number, priorOld: number): Sandbox {
  const root = mkdtempSync(join(tmpdir(), "onboard-"));
  const fake = join(root, "bin");
  const home = join(root, "home");
  const state = join(root, "state");
  mkdirSync(fake);
  mkdirSync(state);
  const f = fwd(state);

  const logArgs = (log: string) =>
    `{ for a in "$@"; do printf '%s\\n' "$a"; done; echo --; } >> "${f}/${log}.log"`;
  writeTool(
    fake,
    "curl",
    `${logArgs("curl")}\ncat > /dev/null\nopen=$(cat "${f}/open")\ncase "$*" in\n  *"crew/$open-"*) echo '[{"number":7}]' ;;\n  *) echo '[]' ;;\nesac`,
  );
  writeTool(fake, "git", logArgs("git"));
  writeTool(fake, "python3", capPython(f));
  writeTool(
    fake,
    "kirocrew",
    `${logArgs("kirocrew")}\nif [ "$1" = cron ] && [ "$2" = add ]; then cat "${f}/add_out"; [ "$(cat "${f}/fail")" = add ] && exit 1; fi\nif [ "$1" = cron ] && [ "$2" = "$(cat "${f}/fail")" ]; then exit 1; fi\nexit 0`,
  );
  writeFileSync(join(state, "open"), openPrefix);
  writeFileSync(join(state, "add_out"), `Added job: ${GOOD_ID} (aavi-watch-onboard-x) [every 86400s]\n`);
  writeFileSync(join(state, "fail"), "none");

  const token = join(root, "token");
  writeFileSync(token, "fake-token-value\n");
  const script = join(root, "onboard.sh");
  const patched = pointToolsAt(scriptSource, fake)
    .replace(/^TOKEN_FILE=\/run\/aavi-bot\/token$/m, `TOKEN_FILE=${fwd(token)}`)
    .replace(/^STATE_DIR=.*$/m, `STATE_DIR=${fwd(join(root, "aavi-state"))}`);
  writeFileSync(script, patched);

  const stateDir = join(root, "aavi-state");
  mkdirSync(stateDir, { recursive: true });
  mkdirSync(home, { recursive: true });
  const runsFile = join(stateDir, "onboard-runs.jsonl");
  const lines: string[] = [];
  for (let i = 0; i < priorOld; i++) lines.push(`{"at":"2000-01-01T00:00:0${i % 10}Z","key":"old","kind":"onboard"}`);
  for (let i = 0; i < priorToday; i++) lines.push(`{"at":"${TODAY()}T00:00:0${i % 10}Z","key":"prior","kind":"fix"}`);
  if (lines.length > 0) writeFileSync(runsFile, lines.join("\n") + "\n");
  if (priorToday >= 3) writeFileSync(join(state, "cap_out"), "limit\n");
  return { root, fake, home, script, runsFile };
}

function callsOf(sb: Sandbox, tool: string): string[][] {
  const file = join(sb.root, "state", `${tool}.log`);
  if (!existsSync(file)) return [];
  const calls: string[][] = [];
  let current: string[] = [];
  for (const line of readFileSync(file, "utf8").split("\n").slice(0, -1)) {
    if (line === "--") {
      calls.push(current);
      current = [];
    } else current.push(line);
  }
  return calls;
}

function runScript(sb: Sandbox, args: string[]) {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^path$/i.test(k)) env[k] = v;
  const base = process.platform === "win32" ? dirname(SH) : (process.env.PATH ?? "/usr/bin:/bin");
  env.PATH = base;
  env.HOME = process.platform === "win32" ? fwd(sb.home) : sb.home;
  // Windows drops everything from a newline on when an argument is passed to sh, so
  // the arguments travel in the environment and an outer sh hands them to the script.
  args.forEach((a, i) => {
    env[`ONBOARD_ARG${i + 1}`] = a;
  });
  const quoted = args.map((_, i) => `"$ONBOARD_ARG${i + 1}"`).join(" ");
  return spawnSync(SH, ["-c", `sh "${fwd(sb.script)}" ${quoted}`], { env, encoding: "utf8", timeout: 60_000 });
}

function realPython(): string | null {
  for (const name of ["python3", "python"]) {
    const r = spawnSync(name, ["-c", "import sys;print(sys.executable)"], { encoding: "utf8" });
    if (r.status === 0 && r.stdout.trim() !== "") return r.stdout.trim();
  }
  return null;
}

const lower = "abcdefghijklmnopqrstuvwxyz".split("");
const alnum = "abcdefghijklmnopqrstuvwxyz0123456789".split("");
const letter = fc.constantFrom(...lower);
const tail = (min: number, max: number) => fc.array(fc.constantFrom(...alnum), { minLength: min, maxLength: max }).map((a) => a.join(""));

const goodKey = fc.oneof(
  letter,
  fc.tuple(letter, tail(31, 31)).map(([a, b]) => a + b),
  fc.tuple(letter, tail(0, 31)).map(([a, b]) => a + b),
);

const badKey = fc.oneof(
  fc.tuple(tail(0, 10), tail(0, 10)).map(([a, b]) => `${a || "a"}-${b}`),
  fc.tuple(fc.constantFrom(..."0123456789".split("")), tail(0, 31)).map(([a, b]) => a + b),
  fc.tuple(tail(0, 5), fc.constantFrom(..."ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("")), tail(0, 5)).map(([a, b, c]) => `a${a}${b}${c}`),
  fc.tuple(letter, tail(32, 32)).map(([a, b]) => a + b),
  fc.constant(""),
  goodKey.map((k) => `${k}\n`),
);

const form = fc.constantFrom("ONBOARD", "FIX");
const openPrefix = fc.constantFrom("none", "onboard", "fix");

function argsFor(kind: string, key: string): string[] {
  return kind === "ONBOARD" ? ["ONBOARD", key, "https://example.org/lead"] : ["FIX", key];
}

describe("onboard.sh (Property 6)", () => {
  it(
    "refuses every bad key with no cron call and no GitHub call",
    () => {
      fc.assert(
        fc.property(form, badKey, fc.nat({ max: 5 }), (kind, key, prior) => {
          expect(KEY_PATTERN.test(key)).toBe(false);
          const sb = makeSandbox("none", prior, 0);
          try {
            const r = runScript(sb, argsFor(kind, key));
            expect(r.status).toBe(1);
            expect(r.stderr.trim()).toBe("onboard: refused bad-key");
            expect(r.stdout).toBe("");
            expect(callsOf(sb, "kirocrew")).toEqual([]);
            expect(callsOf(sb, "curl")).toEqual([]);
            expect(callsOf(sb, "git")).toEqual([]);
          } finally {
            rmSync(sb.root, { recursive: true, force: true });
          }
        }),
        { numRuns: 100 },
      );
    },
    900_000,
  );

  it(
    "for good keys: open PR first, then the daily limit of 3, else the exact add, pause and trigger",
    () => {
      fc.assert(
        fc.property(form, goodKey, openPrefix, fc.nat({ max: 5 }), fc.nat({ max: 3 }), (kind, key, open, priorToday, priorOld) => {
          expect(KEY_PATTERN.test(key)).toBe(true);
          const sb = makeSandbox(open, priorToday, priorOld);
          try {
            const before = existsSync(sb.runsFile) ? readFileSync(sb.runsFile, "utf8") : "";
            const r = runScript(sb, argsFor(kind, key));
            const after = existsSync(sb.runsFile) ? readFileSync(sb.runsFile, "utf8") : "";
            const cron = callsOf(sb, "kirocrew");

            if (open !== "none") {
              expect(r.status).toBe(1);
              expect(r.stderr.trim()).toBe("onboard: refused open-pr");
              expect(cron).toEqual([]);
              expect(after).toBe(before);
              return;
            }
            expect(callsOf(sb, "curl").length).toBe(2);
            if (priorToday >= 3) {
              expect(r.status).toBe(1);
              expect(r.stderr.trim()).toBe("onboard: refused daily-limit");
              expect(cron).toEqual([]);
              expect(after).toBe(before);
              return;
            }

            expect(r.status).toBe(0);
            expect(callsOf(sb, "git")).toEqual([]);
            expect(cron.length).toBe(3);
            const add = cron[0];
            const request = `${READ_FIRST} ${FETCH_FIRST} ${kind === "ONBOARD" ? `ONBOARD ${key} https://example.org/lead` : `FIX ${key}`}`;
            expect(add.slice(0, 2)).toEqual(["cron", "add"]);
            expect(add[2]).toMatch(new RegExp(`^aavi-watch-onboard-${key}-\\d{14}$`));
            expect(add.slice(3)).toEqual([
              request,
              "--agent",
              "aavi-onboarder",
              "--project-path",
              CLONE_PATH,
              "--approval-mode",
              "auto",
              "--timeout-secs",
              "3600",
              "--no-persistent-session",
              "--minimal-context",
              "--every",
              "86400",
            ]);
            expect(cron[1]).toEqual(["cron", "pause", GOOD_ID]);
            expect(cron[2]).toEqual(["cron", "trigger", GOOD_ID]);
            expect(r.stdout).toContain(`job: ${GOOD_ID}`);

            const added = after.slice(before.length);
            expect(after.startsWith(before)).toBe(true);
            const entry = JSON.parse(added.trim());
            expect(entry.key).toBe(key);
            expect(entry.kind).toBe(kind === "ONBOARD" ? "onboard" : "fix");
            expect(entry.at.startsWith("20")).toBe(true);
          } finally {
            rmSync(sb.root, { recursive: true, force: true });
          }
        }),
        { numRuns: 100 },
      );
    },
    900_000,
  );

  it("accepts a key of length 1 and a key of length 32 and refuses one of length 33", () => {
    const cases: Array<[string, number]> = [
      ["a", 0],
      ["a".repeat(31) + "9", 0],
      ["a".repeat(33), 1],
    ];
    for (const [key, status] of cases) {
      const sb = makeSandbox("none", 0, 0);
      try {
        expect(runScript(sb, ["FIX", key]).status).toBe(status);
      } finally {
        rmSync(sb.root, { recursive: true, force: true });
      }
    }
  }, 120_000);

  it("refuses with no job id taken from the wrong line, and removes the job only when one exists", () => {
    const name = "aavi-watch-onboard-k-1";
    const real = `Added job: ${GOOD_ID} (${name}) [every 86400s]`;
    type Case = [string, string, string, string[][], string | null];
    const pausedAndRun = [["cron", "pause", GOOD_ID], ["cron", "trigger", GOOD_ID]];
    const cases: Case[] = [
      ["real line", `${real}\n`, "none", pausedAndRun, null],
      ["real line then warning", `${real}\nwarning: something odd\n`, "none", pausedAndRun, null],
      ["warning before line", `warning: x\n${real}\n`, "none", pausedAndRun, null],
      ["no such line", "Created job abc123\nwarning: x\n", "none", [], "cron-add-failed"],
      ["empty output", "", "none", [], "cron-add-failed"],
      ["id too short", "Added job: abc12 (n) [s]\n", "none", [], "cron-add-failed"],
      ["id uppercase", "Added job: ABC123 (n) [s]\n", "none", [], "cron-add-failed"],
      ["id not hex", "Added job: abcxyz (n) [s]\n", "none", [], "cron-add-failed"],
      ["id 13 chars", "Added job: abcdef0123456 (n) [s]\n", "none", [], "cron-add-failed"],
      ["id 12 chars", "Added job: abcdef012345 (n) [s]\n", "none", [["cron", "pause", "abcdef012345"], ["cron", "trigger", "abcdef012345"]], null],
      ["id 6 chars", "Added job: 012345 (n) [s]\n", "none", [["cron", "pause", "012345"], ["cron", "trigger", "012345"]], null],
      ["no id after prefix", "Added job: \n", "none", [], "cron-add-failed"],
      ["add exits non-zero", `${real}\n`, "add", [], "cron-add-failed"],
      ["pause fails", `${real}\n`, "pause", [["cron", "pause", GOOD_ID], ["cron", "remove", GOOD_ID]], "pause-failed"],
      ["trigger fails", `${real}\n`, "trigger", [["cron", "pause", GOOD_ID], ["cron", "trigger", GOOD_ID], ["cron", "remove", GOOD_ID]], "trigger-failed"],
    ];
    for (const [label, addOut, fail, expected, refusal] of cases) {
      const sb = makeSandbox("none", 0, 0);
      try {
        writeFileSync(join(sb.root, "state", "add_out"), addOut);
        writeFileSync(join(sb.root, "state", "fail"), fail);
        const r = runScript(sb, ["FIX", "k"]);
        const calls = callsOf(sb, "kirocrew").slice(1);
        expect(callsOf(sb, "kirocrew")[0].slice(0, 2), label).toEqual(["cron", "add"]);
        expect(calls, label).toEqual(expected);
        if (refusal === null) {
          expect(r.status, label).toBe(0);
        } else {
          expect(r.status, label).toBe(1);
          expect(r.stderr.trim(), label).toBe(`onboard: refused ${refusal}`);
        }
        // The attempt is recorded before the job starts, so it counts toward the daily limit.
        expect(readFileSync(sb.runsFile, "utf8").trim().split("\n").length, label).toBe(1);
      } finally {
        rmSync(sb.root, { recursive: true, force: true });
      }
    }
  }, 120_000);

  it("prints held and starts no job when the lease is held, for either form", () => {
    fc.assert(
      fc.property(form, goodKey, fc.boolean(), (kind, key, held) => {
        const sb = makeSandbox("none", 0, 0);
        try {
          if (held) writeFileSync(join(sb.root, "state", "lease_held"), "");
          const r = runScript(sb, argsFor(kind, key));
          if (held) {
            expect(r.status).toBe(1);
            expect(r.stdout.trim()).toBe("held");
            expect(callsOf(sb, "kirocrew")).toEqual([]);
            expect(existsSync(sb.runsFile)).toBe(false);
          } else {
            expect(r.status).toBe(0);
          }
        } finally {
          rmSync(sb.root, { recursive: true, force: true });
        }
      }),
      { numRuns: 30 },
    );
  }, 300_000);

  // Property 47: any answer other than exactly ok or limit with exit 0 refuses with cap-unknown.
  it(
    "maps the daily-cap answer to daily-limit, a normal run or cap-unknown",
    () => {
      const answer = fc.constantFrom("ok", "limit", "ok\n", "limit\n", "", "Limit", "OK", "ok ok", "yes", "limit\nok", "1");
      fc.assert(
        fc.property(form, goodKey, answer, fc.constantFrom(0, 1, 2), (kind, key, out, code) => {
          const sb = makeSandbox("none", 0, 0);
          try {
            const st = join(sb.root, "state");
            writeFileSync(join(st, "cap_out"), out);
            writeFileSync(join(st, "cap_code"), String(code));
            const r = runScript(sb, argsFor(kind, key));
            const word = out.replace(/\n+$/, "");
            if (code === 0 && word === "ok") {
              expect(r.status).toBe(0);
              expect(callsOf(sb, "kirocrew").length).toBe(3);
            } else {
              expect(r.status).toBe(1);
              expect(r.stderr.trim()).toBe(`onboard: refused ${code === 0 && word === "limit" ? "daily-limit" : "cap-unknown"}`);
              expect(r.stdout).toBe("");
              expect(callsOf(sb, "kirocrew")).toEqual([]);
              expect(existsSync(sb.runsFile)).toBe(false);
            }
          } finally {
            rmSync(sb.root, { recursive: true, force: true });
          }
        }),
        { numRuns: 60 },
      );
    },
    900_000,
  );

  it("lets the owner run on the ledger {app start, app end, owner start}: 2 of 3", () => {
    const interpreter = realPython();
    if (interpreter === null) return;
    const sb = makeSandbox("none", 0, 0);
    try {
      const day = TODAY();
      writeFileSync(
        sb.runsFile,
        [
          `{"at":"${day}T01:00:00Z","key":"a","kind":"fix","by":"app"}`,
          `{"at":"${day}T02:00:00Z","key":"a","kind":"fix-end","by":"app"}`,
          `{"at":"${day}T03:00:00Z","key":"b","kind":"fix"}`,
        ].join("\n") + "\n",
      );
      const dailycap = fwd(join(repoRoot, "backend", "dailycap.py"));
      const stateFolder = fwd(join(sb.root, "aavi-state"));
      writeTool(
        sb.fake,
        "python3",
        `case "$*" in\n  *dailycap.py*) exec "${fwd(interpreter)}" -I "${dailycap}" check --state-dir "${stateFolder}" ;;\nesac\nexit 0`,
      );
      const r = runScript(sb, ["FIX", "k"]);
      expect(r.stderr).toBe("");
      expect(r.status).toBe(0);
      expect(callsOf(sb, "kirocrew").length).toBe(3);
    } finally {
      rmSync(sb.root, { recursive: true, force: true });
    }
  }, 60_000);

  it("pins the pass path", () => {
    expect(scriptSource).toMatch(/^TOKEN_FILE=\/run\/aavi-bot\/token$/m);
  });
}, PROCESS_TEST_TIMEOUT);

const URL_PREFIX = "https://";
const urlChars = "abcdefghijklmnopqrstuvwxyz0123456789/.-_?=&%".split("");
const urlBody = (min: number, max: number) =>
  fc.array(fc.constantFrom(...urlChars), { minLength: min, maxLength: max }).map((a) => a.join(""));
const goodUrl = fc.oneof(
  urlBody(0, 60).map((b) => URL_PREFIX + b),
  fc.constant(URL_PREFIX + "a".repeat(2000 - URL_PREFIX.length)),
  fc.constant(URL_PREFIX),
);
const badChar = fc.constantFrom(" ", "\t", "\n", "\r", "\v", "\f", "\x01", "\x07", "\x1b", "\x7f");
const badUrl = fc.oneof(
  urlBody(0, 40).map((b) => "http://" + b),
  urlBody(1, 40).map((b) => "example.org/" + b),
  urlBody(0, 40).map((b) => "HTTPS://" + b),
  urlBody(0, 40).map((b) => "Https://" + b),
  urlBody(0, 40).map((b) => " https://" + b),
  urlBody(0, 40).map((b) => "ftp://" + b),
  fc.tuple(urlBody(0, 20), badChar, urlBody(0, 20)).map(([a, c, b]) => URL_PREFIX + a + c + b),
  fc.tuple(urlBody(0, 20), badChar).map(([a, c]) => URL_PREFIX + a + c),
  fc.constant(URL_PREFIX + "a".repeat(2001 - URL_PREFIX.length)),
  fc.constant(""),
);

describe("onboard.sh url check", () => {
  it(
    "refuses a bad url with no cron, curl or git call and accepts a good one",
    () => {
      fc.assert(
        fc.property(fc.oneof(goodUrl, badUrl), (candidate) => {
          const good = candidate.length <= 2000 && /^https:\/\/[^\s\x00-\x1f\x7f]*$/.test(candidate);
          const sb = makeSandbox("none", 0, 0);
          try {
            const r = runScript(sb, ["ONBOARD", "k", candidate]);
            if (good) {
              expect(r.status).toBe(0);
              expect(callsOf(sb, "kirocrew")[0][3]).toBe(`${READ_FIRST} ${FETCH_FIRST} ONBOARD k ${candidate}`);
            } else {
              expect(r.status).toBe(1);
              expect(r.stderr.trim()).toBe("onboard: refused bad-url");
              expect(r.stdout).toBe("");
              expect(callsOf(sb, "kirocrew")).toEqual([]);
              expect(callsOf(sb, "curl")).toEqual([]);
              expect(callsOf(sb, "git")).toEqual([]);
              expect(existsSync(sb.runsFile)).toBe(false);
            }
          } finally {
            rmSync(sb.root, { recursive: true, force: true });
          }
        }),
        { numRuns: 100 },
      );
    },
    900_000,
  );

  it("accepts exactly 2000 characters and refuses 2001", () => {
    for (const [len, status] of [[2000, 0], [2001, 1]] as const) {
      const sb = makeSandbox("none", 0, 0);
      try {
        expect(runScript(sb, ["ONBOARD", "k", URL_PREFIX + "a".repeat(len - URL_PREFIX.length)]).status).toBe(status);
      } finally {
        rmSync(sb.root, { recursive: true, force: true });
      }
    }
  }, 120_000);

  it("does not apply the url check to the FIX form", () => {
    const sb = makeSandbox("none", 0, 0);
    try {
      expect(runScript(sb, ["FIX", "k"]).status).toBe(0);
    } finally {
      rmSync(sb.root, { recursive: true, force: true });
    }
  }, 60_000);
}, PROCESS_TEST_TIMEOUT);
