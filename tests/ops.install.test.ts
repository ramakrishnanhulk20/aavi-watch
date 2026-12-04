// Covers install.sh and uninstall.sh: staging, ACL clean-up, root-only checks (Property 54), no setfacl,
// and one Root_Table that the gate list and the copies both read (Property 57).
// Shell cases skip on Windows. Does not run a real install.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rewriteRootScript, writeRootScriptCopy } from "./helpers/rootScriptCopy.js";
import { PROCESS_TEST_TIMEOUT } from "./helpers/timeout.js";

const realDir = resolve(import.meta.dirname, "..", "ops", "census-push");
const rawOf = (name: string): string => readFileSync(join(realDir, name), "utf8").replace(/\r\n/g, "\n");
const commandsOf = (name: string): string =>
  rawOf(name)
    .split("\n")
    .filter((l) => !l.trim().startsWith("#"))
    .join("\n");
const installRaw = rawOf("install.sh");
const install = commandsOf("install.sh");
const uninstall = commandsOf("uninstall.sh");
const isWindows = process.platform === "win32";

// The test's own list of what install.sh copies or makes as root. The oracle is this list, not the script.
const TARGETS: [string, "dir" | "file"][] = [
  ["$opt", "dir"],
  ["$opt/root-only.py", "file"],
  ["$opt/census-push.mjs", "file"],
  ["$opt/stage-census.py", "file"],
  ["$opt/strip-acl.py", "file"],
  ["$etc", "dir"],
  ["$state", "dir"],
  ["$state/staging", "dir"],
  ["$units/aavi-census-push.service", "file"],
  ["$units/aavi-census-push.timer", "file"],
];
const PRODUCTION = [
  "opt=/opt/aavi-census",
  "state=/var/lib/aavi-census",
  "units=/etc/systemd/system",
  "etc=/etc/aavi-census",
  "app=/home/ubuntu/.kiro/crew/apps/aavi-watch",
];
const SYSTEM_PATH_LINE = "PATH=/usr/sbin:/usr/bin:/sbin:/bin";
const EXPORT_PATH_LINE = "export PATH";
const LINK_REFUSAL = "install: refused, a link is in the way\n";
const UNSAFE_REFUSAL = "install: refused, unsafe\n";

const ROOTS_OF: Record<string, Record<string, string>> = {
  "install.sh": { opt: "/t/opt", state: "/t/state", units: "/t/units", etc: "/t/etc", app: "/t/app" },
  "root-copy.sh": { bot: "/t/bot", units: "/t/units", sbin: "/t/sbin" },
};

const tableRows = (text: string): string[][] => {
  const body = /^table="\n([\s\S]*?)\n"$/m.exec(text)?.[1] ?? "";
  return body
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => l.trim().split(/\s+/));
};

describe("install.sh text (Requirements 9.10, 10.1, 10.2, 10.3, 10.4, 10.6)", () => {
  it("never calls setfacl", () => {
    expect(install).not.toMatch(/setfacl/);
  });

  it("copies by the table with root ownership, and reads the group of the staging rows as aavi-census", () => {
    expect(install).toContain('install -m "$mode" -o root -g "$grp" "$src" "$dst"');
    expect(install).toContain('install -d -m "$mode" -o root -g "$grp" "$dst"');
    expect(install).toContain('grp=aavi-census');
    const rows = tableRows(installRaw);
    const row = (dst: string): string[] | undefined => rows.find((r) => r[2] === dst);
    expect(row("$opt/stage-census.py")).toEqual(["file", "$here/stage-census.py", "$opt/stage-census.py", "0755"]);
    expect(row("$opt/strip-acl.py")).toEqual(["file", "$here/strip-acl.py", "$opt/strip-acl.py", "0755"]);
    expect(row("$opt/root-only.py")).toEqual(["file", "$here/root-only.py", "$opt/root-only.py", "0755"]);
    expect(row("$state/staging")).toEqual(["dir", "-", "$state/staging", "0750"]);
  });

  it("runs strip-acl once with the isolated interpreter", () => {
    const calls = install.split("\n").filter((l) => l.includes("--uid-of"));
    expect(calls).toEqual(['python3 -I "$opt/strip-acl.py" --uid-of aavi-census']);
  });

  it("removes a leftover grant script from the program folder", () => {
    expect(install).toContain('rm -f "$opt/grant-read.sh"');
  });

  it("runs root-only.py with the isolated interpreter, first from the checkout and then from the program folder", () => {
    const calls = install.split("\n").filter((l) => l.includes("root-only.py\"") && l.includes("python3"));
    expect(calls.length).toBeGreaterThanOrEqual(2);
    const interpreter = /^python3 -I "\$(here|opt)\/root-only\.py"/;
    for (const call of calls) expect(call).toMatch(interpreter);
    expect(calls.filter((c) => c.includes('"$here/root-only.py"'))).toHaveLength(1);
    expect(calls.filter((c) => c.includes('"$opt/root-only.py"')).length).toBeGreaterThanOrEqual(2);
  });

  it("checks ownership and mode by name with stat in Gate_1, not with the old helper", () => {
    expect(install).not.toContain("need_root_owned");
    expect(install).toMatch(/stat -c %u/);
    expect(install).toMatch(/stat -c %a/);
    expect(install).toMatch(/& 022/);
  });

  it("runs Gate_1 and Gate_2 before the first echo, folder or copy", () => {
    const lines = install.split("\n");
    const at = (needle: string): number => lines.findIndex((l) => l.includes(needle));
    const gate1 = at("stat -c %u");
    const gate2 = at('python3 -I "$here/root-only.py"');
    expect(gate1).toBeGreaterThan(-1);
    expect(gate2).toBeGreaterThan(gate1);
    for (const needle of ["echo \"install: program folder", "install -d", "install -m", "useradd"]) {
      expect(at(needle), needle).toBeGreaterThan(gate2);
    }
    expect(lines.slice(0, gate2).some((l) => /^\s*(install|cp|mkdir|setfacl|systemctl)\b/.test(l))).toBe(false);
  });

  it("walks every parent of the checkout up to / into the root-only call", () => {
    expect(install).toMatch(/p=\$here\nwhile :; do\n\s+set -- "\$@" "\$p"\n\s+\[ "\$p" != \/ \] \|\| break/);
  });

  it("names mint-token.mjs and ops/server in the checks", () => {
    expect(install).toContain('"$repo/ops/mint-token.mjs"');
    expect(install).toContain('"$repo"/ops/server/*');
  });
}, PROCESS_TEST_TIMEOUT);

describe("install.sh Root_Table and Root_Variables (Requirements 42.1 to 42.4)", () => {
  const code = install.split("\n").filter((l) => l.trim() !== "");

  it("sets and exports the system PATH as the first commands and checks root right after them", () => {
    expect(code[0]).toBe(SYSTEM_PATH_LINE);
    expect(code[1]).toBe(EXPORT_PATH_LINE);
    expect(code[2]).toMatch(/^\[ "\$\(id -u\)" -eq 0 \]/);
  });

  it("sets each Root_Variable once, to its production value", () => {
    for (const line of PRODUCTION) {
      expect(code.filter((l) => l === line), line).toHaveLength(1);
      const name = line.slice(0, line.indexOf("="));
      expect(code.filter((l) => l.startsWith(`${name}=`)), name).toHaveLength(1);
    }
  });

  it("names no target root anywhere but the Root_Variable lines", () => {
    const named = new Set(PRODUCTION);
    const rest = code.filter((l) => !named.has(l) && l !== SYSTEM_PATH_LINE).join("\n");
    expect(rest).not.toMatch(/\/opt\b|\/var\/lib\b|\/etc\b|\/usr\/local\b/);
  });

  it("holds one table that names exactly the targets of the test's list", () => {
    expect(installRaw.split("\n").filter((l) => l.startsWith("table=")), "table lines").toHaveLength(1);
    const rows = tableRows(installRaw);
    for (const row of rows) expect(row, row.join(" ")).toHaveLength(4);
    expect(rows.map((r) => r[2]).sort()).toEqual(TARGETS.map(([t]) => t).sort());
    for (const [target, kind] of TARGETS) expect(rows.find((r) => r[2] === target)?.[0], target).toBe(kind);
    for (const row of rows.filter((r) => r[0] === "dir")) expect(row[1]).toBe("-");
  });

  it("builds the Gate_1 list and drives the copies from that one table, through here-documents", () => {
    const listPart = installRaw.slice(installRaw.indexOf("# The list:"), installRaw.indexOf("# A path that does not exist"));
    const copyPart = /copy_rows\(\) \{[\s\S]*?\n\}\n/.exec(installRaw)?.[0] ?? "";
    expect(listPart).toContain("done <<EOF\n$table\nEOF");
    expect(copyPart).toContain("done <<EOF\n$table\nEOF");
  });

  it("makes every folder and copy through the table, and never names a target in an install line", () => {
    const installs = install.split("\n").filter((l) => /^\s*install\s/.test(l));
    expect(installs).toHaveLength(2);
    for (const line of installs) expect(line).toMatch(/"\$dst"$/);
  });
}, PROCESS_TEST_TIMEOUT);

// Property 60. The expected lines are written out here, not read from a script.
describe.each(["install.sh", "root-copy.sh", "uninstall.sh"])("%s sets and exports PATH before its root check (Requirements 50.1 to 50.5)", (name) => {
  const lines = rawOf(name).split("\n");
  const commands = lines.filter((l) => l.trim() !== "" && !l.trim().startsWith("#"));

  it("holds the shebang on line 1, the PATH line on line 2 and the export on line 3", () => {
    expect(lines[0]).toBe("#!/bin/sh");
    expect(lines[1]).toBe(SYSTEM_PATH_LINE);
    expect(lines[2]).toBe(EXPORT_PATH_LINE);
  });

  it("has those two lines as its first two commands, and the root check as the next one", () => {
    expect(commands.slice(0, 2)).toEqual([SYSTEM_PATH_LINE, EXPORT_PATH_LINE]);
    expect(commands[2]).toMatch(/^\[ "\$\(id -u\)" -eq 0 \] \|\| \{ echo "(install|uninstall): refused, run as root" >&2; exit 1; \}$/);
  });

  it("keeps a test copy working: the fake bin folder is on PATH and the export line stays", () => {
    const copy = rewriteRootScript(rawOf(name), name === "uninstall.sh" ? {} : ROOTS_OF[name], "/fake/bin").split("\n");
    expect(copy[1]).toBe("PATH=/fake/bin");
    expect(copy[2]).toBe(EXPORT_PATH_LINE);
    expect(copy.filter((l) => l.startsWith("PATH="))).toHaveLength(1);
  });
}, PROCESS_TEST_TIMEOUT);

describe("uninstall.sh comment (Requirement 50.3)", () => {
  it("says the script sets and exports its own PATH", () => {
    const comments = rawOf("uninstall.sh")
      .split("\n")
      .filter((l) => l.trim().startsWith("#"))
      .join("\n");
    expect(comments).toMatch(/sets and exports its own `?PATH`?/);
  });
}, PROCESS_TEST_TIMEOUT);

describe("uninstall.sh text (Requirement 10.7)", () => {
  it("removes the staging folder through the state variable (Requirement 55.2)", () => {
    expect(uninstall).toContain('rm -rf "$state"');
    expect(uninstall).toContain("state=/var/lib/aavi-census");
  });
  it("never calls setfacl", () => {
    expect(uninstall).not.toMatch(/setfacl/);
  });
}, PROCESS_TEST_TIMEOUT);

type World = {
  root: string;
  fakeBin: string;
  repo: string;
  here: string;
  installer: string;
  log: string;
  roots: { opt: string; state: string; units: string; etc: string; app: string };
};

// A temporary checkout, temporary roots and fakes. Each Root_Variable line and the PATH line of the
// script copy point there, so no real root path is read or written.
function planWorld(): World {
  const root = mkdtempSync(join(tmpdir(), "ops-install-"));
  const repo = join(root, "repo");
  const here = join(repo, "ops", "census-push");
  const roots = { opt: join(root, "r", "opt"), state: join(root, "r", "state"), units: join(root, "r", "units"), etc: join(root, "r", "etc"), app: join(root, "r", "app") };
  return { root, fakeBin: join(root, "bin"), repo, here, installer: join(here, "install.sh"), log: join(root, "calls.log"), roots };
}

function buildWorld(world: World): World {
  const { root, fakeBin, repo, here, log, roots } = world;
  mkdirSync(fakeBin, { recursive: true });
  mkdirSync(here, { recursive: true });
  mkdirSync(join(repo, "dist"), { recursive: true });
  mkdirSync(join(repo, "ops", "server"), { recursive: true });
  for (const name of ["stage-census.py", "strip-acl.py", "root-only.py", "aavi-census-push.service", "aavi-census-push.timer"]) {
    writeFileSync(join(here, name), readFileSync(join(realDir, name)));
  }
  writeRootScriptCopy(join(realDir, "install.sh"), join(here, "install.sh"), roots, fakeBin);
  writeFileSync(join(repo, "dist", "census-push.mjs"), "x");
  writeFileSync(join(repo, "ops", "mint-token.mjs"), "x");
  for (const name of ["aavi-egress.service", "aavi-egress.sh"]) writeFileSync(join(repo, "ops", "server", name), "x");
  const make = (name: string, body: string): void => {
    const file = join(fakeBin, name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
  };
  make("id", "echo 0");
  for (const name of ["useradd", "install", "setfacl", "systemctl", "rm"]) make(name, `echo "${name} $*" >> "${log}"`);
  // Stands in for stat -c %u|%a. It answers root and 0755 for every path, except that the one path in
  // UNSAFE_PATH answers as UNSAFE_KIND says. "gate2" leaves stat clean so that only python3 refuses.
  make(
    "stat",
    `[ "$1" = -c ] || exit 2
if [ "$3" = "$UNSAFE_PATH" ]; then
  case "$UNSAFE_KIND:$2" in
    owner:%u) echo 1000; exit 0 ;;
    group:%a) echo 775; exit 0 ;;
    world:%a) echo 757; exit 0 ;;
    mask:%a) echo 760; exit 0 ;;
  esac
fi
case "$2" in %u) echo 0 ;; *) echo 755 ;; esac`,
  );
  // Stands in for the real checker: refuses when the one path in UNSAFE_PATH is among the arguments.
  make("python3", `echo "python3 $*" >> "${log}"\nfor a; do [ "$a" != "$UNSAFE_PATH" ] || { echo unsafe; exit 1; }; done`);
  return world;
}

const runIn = (world: World, unsafePath: string, via = world.installer, kind = "group") =>
  spawnSync("/bin/sh", [via], { env: { PATH: world.fakeBin, UNSAFE_PATH: unsafePath, UNSAFE_KIND: kind }, encoding: "utf8" });
const callsOf = (world: World): string[] => (existsSync(world.log) ? readFileSync(world.log, "utf8").split("\n").filter(Boolean) : []);

describe.skipIf(isWindows)("install.sh run (Requirements 9.10, 10.2, 10.3, 10.9)", () => {
  const world = planWorld();
  const { root, repo, here, installer, log, roots } = world;
  const refusal = "install: refused, unsafe\n";
  beforeAll(() => {
    buildWorld(world);
  });
  const run = (unsafePath: string, via = installer, kind = "group") => runIn(world, unsafePath, via, kind);
  const calls = (): string[] => callsOf(world);

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("installs, strips old entries once and calls setfacl on nothing", () => {
    rmSync(log, { force: true });
    const result = run("");
    expect(result.status, result.stderr).toBe(0);
    const seen = calls();
    expect(seen).toContain(`python3 -I ${roots.opt}/strip-acl.py --uid-of aavi-census`);
    expect(seen).toContain("install -m 0755 -o root -g root " + join(here, "root-only.py") + ` ${roots.opt}/root-only.py`);
    expect(seen).toContain("install -m 0644 -o root -g root " + join(repo, "dist", "census-push.mjs") + ` ${roots.opt}/census-push.mjs`);
    expect(seen).toContain(`install -d -m 0755 -o root -g root ${roots.opt}`);
    expect(seen).toContain(`install -d -m 0700 -o root -g root ${roots.etc}`);
    expect(seen).toContain(`install -d -m 0750 -o root -g aavi-census ${roots.state}/staging`);
    expect(seen).toContain("install -m 0644 -o root -g root " + join(here, "aavi-census-push.timer") + ` ${roots.units}/aavi-census-push.timer`);
    expect(seen).toContain(`rm -f ${roots.opt}/grant-read.sh`);
    expect(seen.some((c) => c.startsWith("setfacl"))).toBe(false);
  });

  const checkCalls = (): string[] => calls().filter((c) => c.startsWith(`python3 -I ${roots.opt}/root-only.py`));

  it("runs root-only.py on every installed file, every parent up to /, the units, mint-token.mjs, ops/server and the staging folder", () => {
    rmSync(log, { force: true });
    const result = run("");
    expect(result.status, result.stderr).toBe(0);
    const args = checkCalls().flatMap((c) => c.split(" ").slice(3));
    const want = [
      here, repo, root, "/",
      join(here, "install.sh"), join(here, "stage-census.py"), join(here, "strip-acl.py"), join(here, "root-only.py"),
      join(here, "aavi-census-push.service"), join(here, "aavi-census-push.timer"),
      join(repo, "dist", "census-push.mjs"), join(repo, "ops", "mint-token.mjs"),
      join(repo, "ops", "server", "aavi-egress.service"), join(repo, "ops", "server", "aavi-egress.sh"),
      roots.opt, `${roots.opt}/census-push.mjs`, `${roots.opt}/stage-census.py`,
      `${roots.opt}/strip-acl.py`, `${roots.opt}/root-only.py`,
      `${roots.units}/aavi-census-push.service`, `${roots.units}/aavi-census-push.timer`,
      roots.state, `${roots.state}/staging`,
    ];
    for (const path of want) expect(args, path).toContain(path);
  });

  // Property 54, example cases: each unsafe checkout path refuses with one short line and no later step.
  const badPaths: [string, string][] = [
    ["the folder holding install.sh", here],
    ["the checkout folder", repo],
    ["a parent of the checkout", root],
    ["the filesystem root", "/"],
    ["stage-census.py", join(here, "stage-census.py")],
    ["strip-acl.py", join(here, "strip-acl.py")],
    ["the program file", join(repo, "dist", "census-push.mjs")],
    ["the unit file", join(here, "aavi-census-push.timer")],
    ["mint-token.mjs", join(repo, "ops", "mint-token.mjs")],
    ["a file under ops/server", join(repo, "ops", "server", "aavi-egress.sh")],
  ];
  const later = (w: World): RegExp => new RegExp(`^(install|setfacl|systemctl) |^python3 -I ${w.roots.opt}/strip-acl`);
  it.each(badPaths)("refuses when %s can be written by another user", (_name, path) => {
    rmSync(log, { force: true });
    const result = run(path);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toBe(refusal);
    expect(result.stdout).toBe("");
    expect(calls().filter((c) => later(world).test(c))).toEqual([]);
  });

  it.each(badPaths)("Gate_2 alone refuses %s before any copy", (_name, path) => {
    rmSync(log, { force: true });
    const result = run(path, installer, "gate2");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toBe(refusal);
    expect(result.stdout).toBe("");
    expect(calls().filter((c) => later(world).test(c))).toEqual([]);
  });

  // The installed copies do not exist before the copy, so only the check after the copy can refuse them.
  it.each([
    ["the installed staging script", `${roots.opt}/stage-census.py`],
    ["root-only.py itself", `${roots.opt}/root-only.py`],
    ["the staging folder", `${roots.state}/staging`],
  ])("refuses an installed copy of %s that is unsafe after the copy, before the old entries and the units", (_name, path) => {
    rmSync(log, { force: true });
    const result = run(path, installer, "gate2");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toBe(refusal);
    expect(calls().filter((c) => /^(setfacl|systemctl) |^python3 -I \S*\/strip-acl/.test(c))).toEqual([]);
  });

  it.each([
    ["an owner other than 0", "owner"],
    ["a group write bit", "group"],
    ["a world write bit", "world"],
    ["a mask that shows as group bits", "mask"],
  ])("Gate_1 refuses %s with one short line and no call", (_name, kind) => {
    rmSync(log, { force: true });
    const result = run(join(here, "stage-census.py"), installer, kind);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toBe(refusal);
    expect(result.stderr).not.toContain(root);
    expect(result.stdout).toBe("");
    expect(calls().filter((c) => !c.startsWith("stat"))).toEqual([]);
  });

  it("Gate_1 refuses a link at a script of the checkout before any call", () => {
    const script = join(here, "strip-acl.py");
    const kept = readFileSync(script);
    const target = join(root, "strip-elsewhere.py");
    writeFileSync(target, "x");
    rmSync(script);
    symlinkSync(target, script);
    rmSync(log, { force: true });
    const result = run("");
    rmSync(script);
    writeFileSync(script, kept);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toBe("install: refused, a link is in the way\n");
    expect(result.stdout).toBe("");
    expect(calls()).toEqual([]);
  });

  it("refuses when a parent of the checkout is a link", () => {
    const linked = join(root, "linked");
    symlinkSync(repo, linked);
    rmSync(log, { force: true });
    const result = run("", join(linked, "ops", "census-push", "install.sh"));
    expect(result.status).not.toBe(0);
    expect(result.stderr).toBe("install: refused, a link is in the way\n");
    expect(calls()).toEqual([]);
  });

  it("refuses when a link sits at the program path", () => {
    const target = join(root, "elsewhere.mjs");
    writeFileSync(target, "x");
    const program = join(repo, "dist", "census-push.mjs");
    rmSync(program, { force: true });
    symlinkSync(target, program);
    rmSync(log, { force: true });
    const result = run("");
    rmSync(program, { force: true });
    writeFileSync(program, "x");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toBe("install: refused, a link is in the way\n");
    expect(result.stderr).not.toContain(target);
    expect(calls()).toEqual([]);
  });
}, PROCESS_TEST_TIMEOUT);

// Property 57: for every target of the table and each of four faults, a target that already exists
// refuses before any copy. The expected targets come from the test's own list.
describe.skipIf(isWindows)("install.sh refuses an unsafe target that already exists, before any copy (Requirements 42.5, 42.6, 42.7)", () => {
  const worlds: World[] = [];
  afterAll(() => {
    for (const w of worlds) rmSync(w.root, { recursive: true, force: true });
  });

  const resolveTarget = (w: World, target: string): string =>
    target.replace(/^\$(opt|state|units|etc)/, (_m, name: keyof World["roots"]) => w.roots[name]);
  const tree = (dir: string, base = dir): string[] =>
    readdirSync(dir, { withFileTypes: true })
      .flatMap((e) => {
        const p = join(dir, e.name);
        const rel = relative(base, p);
        return e.isDirectory() ? [`${rel}/`, ...tree(p, base)] : [rel];
      })
      .filter((rel) => rel !== "calls.log")
      .sort();

  const faults: [string, string][] = [
    ["a link", "link"],
    ["an owner other than root", "owner"],
    ["a group write bit", "group"],
    ["an other write bit", "world"],
  ];
  const cases = TARGETS.flatMap(([target, kind]) => faults.map(([faultName, fault]) => [target, kind, faultName, fault] as const));

  it.each(cases)("refuses %s (%s) with %s", (target, kind, _faultName, fault) => {
    const world = buildWorld(planWorld());
    worlds.push(world);
    const path = resolveTarget(world, target);
    if (fault === "link") {
      mkdirSync(join(path, ".."), { recursive: true });
      const elsewhere = join(world.root, "elsewhere");
      mkdirSync(elsewhere);
      symlinkSync(elsewhere, path);
    } else if (kind === "dir") {
      mkdirSync(path, { recursive: true });
    } else {
      mkdirSync(join(path, ".."), { recursive: true });
      writeFileSync(path, "x");
    }
    const before = tree(world.root);
    const result = runIn(world, path, world.installer, fault === "link" ? "none" : fault);
    expect(result.status).not.toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe(fault === "link" ? LINK_REFUSAL : UNSAFE_REFUSAL);
    expect(result.stderr).not.toContain(world.root);
    expect(tree(world.root)).toEqual(before);
    expect(callsOf(world).filter((c) => /^(install|setfacl|systemctl)\b/.test(c))).toEqual([]);
  });
}, PROCESS_TEST_TIMEOUT);
