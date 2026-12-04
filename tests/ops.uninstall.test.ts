// Property 65: uninstall.sh refuses to run from a place that another user can write, and removes
// nothing when it refuses. Each run uses a copy of the script, a fake bin folder and a temporary root,
// so no real path is touched. Shell cases skip on Windows because they need /bin/sh and a POSIX tree.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { writeRootScriptCopy } from "./helpers/rootScriptCopy.js";
import { PROCESS_TEST_TIMEOUT } from "./helpers/timeout.js";

const realDir = resolve(import.meta.dirname, "..", "ops", "census-push");
const isWindows = process.platform === "win32";
const LINK_REFUSAL = "uninstall: refused, a link is in the way\n";
const UNSAFE_REFUSAL = "uninstall: refused, unsafe\n";
const REMOVING = /^(rm|systemctl|rmdir|userdel)\b/;

type World = { root: string; fakeBin: string; repo: string; here: string; script: string; log: string; r: Record<"opt" | "state" | "units" | "etc", string> };

function buildWorld(): World {
  const root = mkdtempSync(join(tmpdir(), "ops-uninstall-"));
  const repo = join(root, "repo");
  const here = join(repo, "ops", "census-push");
  const fakeBin = join(root, "bin");
  const log = join(root, "calls.log");
  const r = { opt: join(root, "r", "opt"), state: join(root, "r", "state"), units: join(root, "r", "units"), etc: join(root, "r", "etc") };
  mkdirSync(fakeBin, { recursive: true });
  mkdirSync(here, { recursive: true });
  writeFileSync(join(here, "root-only.py"), readFileSync(join(realDir, "root-only.py")));
  writeRootScriptCopy(join(realDir, "uninstall.sh"), join(here, "uninstall.sh"), r, fakeBin);
  const make = (name: string, body: string): void => {
    const file = join(fakeBin, name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
  };
  make("id", "echo 0");
  for (const name of ["rm", "systemctl", "rmdir", "userdel"]) make(name, `echo "${name} $*" >> "${log}"`);
  // Answers root and 0755 for every path, except that UNSAFE_PATH answers as UNSAFE_KIND says.
  make(
    "stat",
    `[ "$1" = -c ] || exit 2
if [ "$3" = "$UNSAFE_PATH" ]; then
  case "$UNSAFE_KIND:$2" in
    owner:%u) echo 1000; exit 0 ;;
    group:%a) echo 775; exit 0 ;;
    world:%a) echo 757; exit 0 ;;
  esac
fi
case "$2" in %u) echo 0 ;; *) echo 755 ;; esac`,
  );
  // Stands in for root-only.py, which checks access entries: refuses when UNSAFE_PATH is an argument.
  make("python3", `echo "python3 $*" >> "${log}"\nfor a; do [ "$a" != "$UNSAFE_PATH" ] || { echo unsafe; exit 1; }; done`);
  return { root, fakeBin, repo, here, script: join(here, "uninstall.sh"), log, r };
}

const run = (w: World, unsafePath: string, kind: string, via = w.script) =>
  spawnSync("/bin/sh", [via], { env: { PATH: w.fakeBin, UNSAFE_PATH: unsafePath, UNSAFE_KIND: kind }, encoding: "utf8" });
const callsOf = (w: World): string[] => (existsSync(w.log) ? readFileSync(w.log, "utf8").split("\n").filter(Boolean) : []);

describe("uninstall.sh variables (Requirements 55.1, 55.2)", () => {
  const code = readFileSync(join(realDir, "uninstall.sh"), "utf8")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((l) => l.trim() !== "" && !l.trim().startsWith("#"));
  const production = ["opt=/opt/aavi-census", "state=/var/lib/aavi-census", "units=/etc/systemd/system", "etc=/etc/aavi-census"];

  it("sets each folder once at the top and names none of them anywhere else", () => {
    for (const line of production) expect(code.filter((l) => l === line), line).toHaveLength(1);
    const rest = code.filter((l) => !production.includes(l)).join("\n");
    expect(rest).not.toMatch(/\/opt\b|\/var\/lib\b|\/etc\b/);
  }, PROCESS_TEST_TIMEOUT);
});

describe.skipIf(isWindows)("uninstall.sh gate (Requirements 55.3 to 55.9)", () => {
  const worlds: World[] = [];
  const fresh = (): World => {
    const w = buildWorld();
    worlds.push(w);
    return w;
  };
  afterAll(() => {
    for (const w of worlds) rmSync(w.root, { recursive: true, force: true });
  });

  const chain = (w: World): [string, string][] => [
    ["the script itself", w.script],
    ["root-only.py", join(w.here, "root-only.py")],
    ["the script folder", w.here],
    ["a parent folder", join(w.repo, "ops")],
    ["the checkout folder", w.repo],
    ["the folder above the checkout", w.root],
    ["the filesystem root", "/"],
  ];
  const faults: [string, string][] = [
    ["an owner other than root", "owner"],
    ["a group write bit", "group"],
    ["an other write bit", "world"],
    ["an access entry", "gate2"],
  ];
  const names = ["the script itself", "root-only.py", "the script folder", "a parent folder", "the checkout folder", "the folder above the checkout", "the filesystem root"];
  const cases = names.flatMap((n, i) => faults.map(([f, kind]) => [n, f, i, kind] as const));

  it.each(cases)("refuses %s with %s and removes nothing", (_n, _f, index, kind) => {
    const w = fresh();
    const result = run(w, chain(w)[index][1], kind);
    expect(result.status).toBe(1);
    expect(result.stderr).toBe(UNSAFE_REFUSAL);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toContain(w.root);
    expect(callsOf(w).filter((c) => REMOVING.test(c))).toEqual([]);
  });

  it("owner fault case: refuses an owner other than root on the script's own file", () => {
    const w = fresh();
    const result = run(w, w.script, "owner");
    expect(result.status).toBe(1);
    expect(result.stderr).toBe(UNSAFE_REFUSAL);
    expect(callsOf(w).filter((c) => REMOVING.test(c))).toEqual([]);
  });

  it("refuses when the script itself is a link", () => {
    const w = fresh();
    const elsewhere = join(w.root, "elsewhere.sh");
    writeFileSync(elsewhere, readFileSync(w.script));
    rmSync(w.script);
    symlinkSync(elsewhere, w.script);
    const result = run(w, "", "none");
    expect(result.status).toBe(1);
    expect(result.stderr).toBe(LINK_REFUSAL);
    expect(result.stdout).toBe("");
    expect(callsOf(w).filter((c) => REMOVING.test(c))).toEqual([]);
  });

  it("refuses when root-only.py is a link", () => {
    const w = fresh();
    const helper = join(w.here, "root-only.py");
    const elsewhere = join(w.root, "elsewhere.py");
    writeFileSync(elsewhere, "x");
    rmSync(helper);
    symlinkSync(elsewhere, helper);
    const result = run(w, "", "none");
    expect(result.status).toBe(1);
    expect(result.stderr).toBe(LINK_REFUSAL);
    expect(callsOf(w).filter((c) => REMOVING.test(c))).toEqual([]);
  });

  it("refuses when a folder above the script is a link", () => {
    const w = fresh();
    const linked = join(w.root, "linked");
    symlinkSync(w.repo, linked);
    const result = run(w, "", "none", join(linked, "ops", "census-push", "uninstall.sh"));
    expect(result.status).toBe(1);
    expect(result.stderr).toBe(LINK_REFUSAL);
    expect(result.stdout).toBe("");
    expect(callsOf(w).filter((c) => REMOVING.test(c))).toEqual([]);
  });

  it("passes a clean chain and removes only paths inside the temporary root", () => {
    const w = fresh();
    const result = run(w, "", "none");
    expect(result.status, result.stderr).toBe(0);
    const calls = callsOf(w);
    const unit = (n: string): string => `${w.r.units}/aavi-census-push.${n}`;
    expect(calls).toContain(`rm -f ${unit("service")} ${unit("timer")}`);
    expect(calls).toContain(`rm -rf ${w.r.state}`);
    expect(calls).toContain(`rm -rf ${w.r.opt}`);
    expect(calls).toContain(`rm -rf ${w.r.etc}`);
    for (const line of calls.filter((c) => c.startsWith("rm "))) {
      for (const arg of line.split(" ").slice(1).filter((a) => !a.startsWith("-"))) expect(arg.startsWith(`${w.root}/r/`), arg).toBe(true);
    }
    expect(calls.some((c) => c.startsWith("python3 -I ") && c.includes(join(w.here, "root-only.py")))).toBe(true);
  });
}, PROCESS_TEST_TIMEOUT);
