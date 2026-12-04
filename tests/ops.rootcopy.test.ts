// Covers root-copy.sh: every copy that root makes from the checkout passes Gate_1 and Gate_2 first (Requirements 34, 42).
// The script names each target root once and keeps one table that the gate list and the copies both read.
// Shell cases skip on Windows. Does not run a real copy.
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeRootScriptCopy } from "./helpers/rootScriptCopy.js";
import { PROCESS_TEST_TIMEOUT } from "./helpers/timeout.js";

const realDir = resolve(import.meta.dirname, "..", "ops", "census-push");
const text = (name: string): string => readFileSync(join(realDir, name), "utf8").replace(/\r\n/g, "\n");
const rootCopy = text("root-copy.sh");
const installer = text("install.sh");
const isWindows = process.platform === "win32";

// The test's own list of what root-copy.sh makes or copies as root: target, kind, source under the checkout, mode.
// The oracle is this list, not the script.
const TARGETS: [string, "dir" | "file", string, string][] = [
  ["$bot", "dir", "-", "0755"],
  ["$bot/mint-token.mjs", "file", "ops/mint-token.mjs", "0755"],
  ["$bot/git-credential-aavi-bot", "file", "ops/git-credential-aavi-bot", "0755"],
  ["$units/aavi-bot-token.service", "file", "ops/aavi-bot-token.service", "0644"],
  ["$units/aavi-bot-token.timer", "file", "ops/aavi-bot-token.timer", "0644"],
  ["$sbin/aavi-egress.sh", "file", "ops/server/aavi-egress.sh", "0755"],
  ["$units/aavi-egress.service", "file", "ops/server/aavi-egress.service", "0644"],
];
const PRODUCTION = ["bot=/opt/aavi-bot", "units=/etc/systemd/system", "sbin=/usr/local/sbin"];
const SYSTEM_PATH_LINE = "PATH=/usr/sbin:/usr/bin:/sbin:/bin";

const tableRows = (source: string): string[][] => {
  const body = /^table="\n([\s\S]*?)\n"$/m.exec(source)?.[1] ?? "";
  return body
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l) => l.trim().split(/\s+/));
};

// The three parts of a gate: the refusal functions, the filter and Gate_1 loop, and the Gate_2 call.
// Only the list of paths between them may differ.
const gateParts = (source: string): string[] => {
  const functions = /refuse_unsafe\(\) \{[\s\S]*?\n(?=# The list:)/.exec(source)?.[0] ?? "";
  const loops = /# A path that does not exist is skipped[\s\S]*?\ndone\n[\s\S]*?\ndone\n/.exec(source)?.[0] ?? "";
  const gate2 = /^python3 -I "\$here\/root-only\.py" "\$@" >\/dev\/null \|\| refuse_unsafe$/m.exec(source)?.[0] ?? "";
  return [functions, loops, gate2];
};

describe("root-copy.sh text (Requirements 34.1, 34.7)", () => {
  it("has the same gate functions, Gate_1 loop and Gate_2 call as install.sh", () => {
    const mine = gateParts(rootCopy);
    const theirs = gateParts(installer);
    for (const part of mine) expect(part.length).toBeGreaterThan(20);
    expect(mine).toEqual(theirs);
  });

  it("sources no file from the checkout", () => {
    const commands = rootCopy.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");
    expect(commands).not.toMatch(/^\s*(\.|source)\s/m);
  });

  it("runs Gate_1 and Gate_2 before the first echo, folder or copy", () => {
    const lines = rootCopy.split("\n").filter((l) => !l.trim().startsWith("#"));
    const at = (needle: string): number => lines.findIndex((l) => l.includes(needle));
    const gate1 = at("stat -c %u");
    const gate2 = at('python3 -I "$here/root-only.py"');
    expect(gate1).toBeGreaterThan(-1);
    expect(gate2).toBeGreaterThan(gate1);
    expect(lines.slice(0, gate2).some((l) => /^\s*(install|cp|mkdir|setfacl|systemctl)\b/.test(l))).toBe(false);
  });
}, PROCESS_TEST_TIMEOUT);

describe("root-copy.sh Root_Table and Root_Variables (Requirements 42.1 to 42.4)", () => {
  const code = rootCopy.split("\n").filter((l) => l.trim() !== "" && !l.trim().startsWith("#"));

  it("sets and exports the system PATH as the first commands and checks root right after them", () => {
    expect(code[0]).toBe(SYSTEM_PATH_LINE);
    expect(code[1]).toBe("export PATH");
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
    expect(rootCopy.split("\n").filter((l) => l.startsWith("table=")), "table lines").toHaveLength(1);
    const rows = tableRows(rootCopy);
    for (const row of rows) expect(row, row.join(" ")).toHaveLength(4);
    expect(rows.map((r) => r[2]).sort()).toEqual(TARGETS.map(([t]) => t).sort());
    for (const [target, kind, source, mode] of TARGETS) {
      const row = rows.find((r) => r[2] === target);
      expect(row?.[0], target).toBe(kind);
      expect(row?.[1], target).toBe(source === "-" ? "-" : `$repo/${source}`);
      expect(row?.[3], target).toBe(mode);
    }
  });

  it("builds the Gate_1 list and drives the copies from that one table, through here-documents", () => {
    const listPart = rootCopy.slice(rootCopy.indexOf("# The list:"), rootCopy.indexOf("# A path that does not exist"));
    expect(listPart).toContain("done <<EOF\n$table\nEOF");
    const copies = rootCopy.split("\n").filter((l) => /^\s*install\s/.test(l));
    expect(copies).toHaveLength(2);
    for (const line of copies) expect(line).toMatch(/"\$dst"$/);
    const afterGate = rootCopy.slice(rootCopy.indexOf('python3 -I "$here/root-only.py"'));
    expect(afterGate).toContain("done <<EOF\n$table\nEOF");
  });
}, PROCESS_TEST_TIMEOUT);

type World = {
  root: string;
  fakeBin: string;
  repo: string;
  here: string;
  script: string;
  log: string;
  roots: { bot: string; units: string; sbin: string };
};

const planWorld = (): World => {
  const root = mkdtempSync(join(tmpdir(), "ops-rootcopy-"));
  const repo = join(root, "repo");
  const here = join(repo, "ops", "census-push");
  const roots = { bot: join(root, "r", "bot"), units: join(root, "r", "units"), sbin: join(root, "r", "sbin") };
  return { root, fakeBin: join(root, "bin"), repo, here, script: join(here, "root-copy.sh"), log: join(root, "calls.log"), roots };
};

const buildWorld = (world: World): World => {
  const { fakeBin, repo, here, log, roots, script } = world;
  mkdirSync(fakeBin, { recursive: true });
  mkdirSync(here, { recursive: true });
  mkdirSync(join(repo, "ops", "server"), { recursive: true });
  copyFileSync(join(realDir, "root-only.py"), join(here, "root-only.py"));
  writeRootScriptCopy(join(realDir, "root-copy.sh"), script, roots, fakeBin);
  for (const [, , source] of TARGETS) if (source !== "-") writeFileSync(join(repo, source), "x");
  const make = (name: string, body: string): void => {
    const file = join(fakeBin, name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
  };
  make("id", "echo 0");
  for (const name of ["install", "cp", "mkdir", "systemctl", "setfacl"]) make(name, `echo "${name} $*" >> "${log}"`);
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
  make("python3", `echo "python3 $*" >> "${log}"\nfor a; do [ "$a" != "$UNSAFE_PATH" ] || { echo unsafe; exit 1; }; done`);
  return world;
};

const runIn = (world: World, unsafePath: string, kind = "group", via = world.script) =>
  spawnSync("/bin/sh", [via], { env: { PATH: world.fakeBin, UNSAFE_PATH: unsafePath, UNSAFE_KIND: kind }, encoding: "utf8" });
const callsOf = (world: World): string[] => (existsSync(world.log) ? readFileSync(world.log, "utf8").split("\n").filter(Boolean) : []);
const writesOf = (world: World): string[] => callsOf(world).filter((c) => /^(install|cp|mkdir|systemctl|setfacl) /.test(c));
const resolveTarget = (w: World, target: string): string =>
  target.replace(/^\$(bot|units|sbin)/, (_m, name: keyof World["roots"]) => w.roots[name]);

describe.skipIf(isWindows)("root-copy.sh run (Requirements 34.2, 34.3, 34.4, 34.6)", () => {
  const world = planWorld();
  const { root, repo, here, log } = world;
  const refusal = "install: refused, unsafe\n";
  const sources = TARGETS.filter(([, kind]) => kind === "file").map(
    ([target, , source, mode]) => [target, join(repo, source), resolveTarget(world, target), mode] as const,
  );
  const run = (unsafePath: string, kind = "group") => runIn(world, unsafePath, kind);
  beforeAll(() => {
    buildWorld(world);
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("copies the six files with the modes the READMEs gave, after the gates", () => {
    rmSync(log, { force: true });
    const result = run("");
    expect(result.status, result.stderr).toBe(0);
    const seen = callsOf(world);
    for (const [, source, target, mode] of sources) {
      expect(seen, target).toContain(`install -m ${mode} -o root -g root ${source} ${target}`);
    }
    expect(seen).toContain(`install -d -m 0755 -o root -g root ${world.roots.bot}`);
    const firstInstall = seen.findIndex((c) => c.startsWith("install"));
    const lastGate = seen.map((c) => c.startsWith("python3")).lastIndexOf(true);
    expect(lastGate).toBeGreaterThan(-1);
    expect(firstInstall).toBeGreaterThan(lastGate);
  });

  it("puts every source, its parents up to / and root-only.py on the Gate_2 list", () => {
    rmSync(log, { force: true });
    run("");
    const args = callsOf(world).filter((c) => c.startsWith("python3")).flatMap((c) => c.split(" ").slice(3));
    for (const [, source] of sources) expect(args, source).toContain(source);
    for (const path of [here, join(repo, "ops"), join(repo, "ops", "server"), repo, root, "/", join(here, "root-only.py")]) {
      expect(args, path).toContain(path);
    }
  });

  it.each(sources)("refuses a group-writable %s source and copies nothing", (_name, source) => {
    rmSync(log, { force: true });
    const result = run(source);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toBe(refusal);
    expect(result.stdout).toBe("");
    expect(writesOf(world)).toEqual([]);
  });

  it.each(sources)("Gate_2 alone refuses %s source and copies nothing", (_name, source) => {
    rmSync(log, { force: true });
    const result = run(source, "gate2");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toBe(refusal);
    expect(writesOf(world)).toEqual([]);
  });

  it.each([
    ["the folder holding the script", here],
    ["the checkout folder", repo],
    ["a parent of the checkout", root],
    ["the filesystem root", "/"],
    ["root-only.py", join(here, "root-only.py")],
  ])("refuses when %s can be written by another user", (_name, path) => {
    rmSync(log, { force: true });
    const result = run(path);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toBe(refusal);
    expect(result.stdout).toBe("");
    expect(writesOf(world)).toEqual([]);
  });

  it("refuses a link as a source and copies nothing", () => {
    const [, source] = sources[0];
    const kept = readFileSync(source);
    const target = join(root, "elsewhere.mjs");
    writeFileSync(target, "x");
    rmSync(source);
    symlinkSync(target, source);
    rmSync(log, { force: true });
    const result = run("");
    rmSync(source);
    writeFileSync(source, kept);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toBe("install: refused, a link is in the way\n");
    expect(result.stderr).not.toContain(target);
    expect(callsOf(world)).toEqual([]);
  });

  it("refuses when a source is missing and copies nothing", () => {
    const [, source] = sources[1];
    const kept = readFileSync(source);
    rmSync(source);
    rmSync(log, { force: true });
    const result = run("");
    writeFileSync(source, kept);
    expect(result.status).not.toBe(0);
    expect(result.stderr).not.toContain(root);
    expect(writesOf(world)).toEqual([]);
  });
}, PROCESS_TEST_TIMEOUT);

// For every target of the test's list and each of four faults, a target that already exists
// refuses before any copy.
describe.skipIf(isWindows)("root-copy.sh refuses an unsafe target that already exists, before any copy (Requirements 42.5, 42.6, 42.7)", () => {
  const worlds: World[] = [];
  afterAll(() => {
    for (const w of worlds) rmSync(w.root, { recursive: true, force: true });
  });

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
    const result = runIn(world, path, fault === "link" ? "none" : fault);
    expect(result.status).not.toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe(fault === "link" ? "install: refused, a link is in the way\n" : "install: refused, unsafe\n");
    expect(result.stderr).not.toContain(world.root);
    expect(tree(world.root)).toEqual(before);
    expect(callsOf(world).filter((c) => /^(install|setfacl|systemctl)\b/.test(c))).toEqual([]);
  });
}, PROCESS_TEST_TIMEOUT);
