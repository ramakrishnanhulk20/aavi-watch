// Covers the census push read access fix: the unit pre-step, the grant-read.sh text, its refusals
// and calls, and how install.sh installs it. Shell-run cases skip on Windows. The sh -n checks
// run on Windows too when Git for Windows' sh.exe is found, and skip if it is not.
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = resolve(import.meta.dirname, "..", "ops", "census-push");
const unit = readFileSync(join(dir, "aavi-census-push.service"), "utf8");
const read = (name: string): string => readFileSync(join(dir, name), "utf8");
const commandsOf = (name: string): string =>
  read(name)
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith("#"))
    .join("\n");
const isWindows = process.platform === "win32";

const findSh = (): string | undefined => {
  if (!isWindows) return "sh";
  const bases = [process.env["ProgramFiles"], process.env["ProgramW6432"], "C:\\Program Files"];
  for (const base of bases) {
    if (!base) continue;
    for (const rel of ["Git\\usr\\bin\\sh.exe", "Git\\bin\\sh.exe"]) {
      const candidate = join(base, rel);
      if (existsSync(candidate)) return candidate;
    }
  }
  return undefined;
};
const sh = findSh();

const app = "/home/ubuntu/.kiro/crew/apps/aavi-watch";
const data = `${app}/data`;
const components = [
  "/home",
  "/home/ubuntu",
  "/home/ubuntu/.kiro",
  "/home/ubuntu/.kiro/crew",
  "/home/ubuntu/.kiro/crew/apps",
  app,
  data,
  `${data}/census.jsonl`,
  `${data}/fields.jsonl`,
];
const folders = components.slice(1, 7);

describe("grant-read pre-step (Requirements 2.1, 2.2, 2.3)", () => {
  it("unit runs grant-read.sh as root before the push", () => {
    const lines = unit.split(/\r?\n/).map((l) => l.trim());
    expect(lines).toContain("ExecStartPre=+/opt/aavi-census/grant-read.sh");
  });
  it("unit still runs the push as aavi-census", () => {
    const lines = unit.split(/\r?\n/).map((l) => l.trim());
    expect(lines.filter((l) => l === "User=aavi-census")).toHaveLength(1);
  });
  it("grant-read.sh exists", () => {
    expect(existsSync(join(dir, "grant-read.sh"))).toBe(true);
  });
});

describe("grant-read.sh text (Requirements 2.1, 2.2, 2.4)", () => {
  const text = commandsOf("grant-read.sh");
  const setfaclLines = text.split("\n").filter((l) => /\bsetfacl\b/.test(l));

  it("calls setfacl, and every call uses -P", () => {
    expect(setfaclLines.length).toBeGreaterThan(0);
    for (const line of setfaclLines) expect(line).toMatch(/setfacl -P /);
  });
  it("never passes -n or -d, and sets no mask entry", () => {
    for (const line of setfaclLines) {
      expect(line).not.toMatch(/setfacl\s+(-\S+\s+)*-\w*[nd]\w*(\s|$)/);
    }
    expect(text).not.toMatch(/m::/);
    expect(text).not.toMatch(/--no-mask/);
  });
});

describe("sh -n (Requirements 2.1, 2.5)", () => {
  it.skipIf(sh === undefined)("grant-read.sh and install.sh parse", () => {
    for (const name of ["grant-read.sh", "install.sh"]) {
      const result = spawnSync(sh as string, ["-n", join(dir, name).replace(/\\/g, "/")], { encoding: "utf8" });
      expect(result.status, `${name}: ${result.stderr}`).toBe(0);
    }
  });
});

describe("install.sh text (Requirements 2.5, 3.4)", () => {
  const text = commandsOf("install.sh");
  it("installs grant-read.sh root-owned with mode 0755", () => {
    expect(text).toContain(
      'install -m 0755 -o root -g root "$here/grant-read.sh" /opt/aavi-census/grant-read.sh',
    );
  });
  it("calls the installed script", () => {
    expect(text.split("\n")).toContain("/opt/aavi-census/grant-read.sh");
  });
  it("checks the installed path for a link", () => {
    expect(text).toMatch(/for path in [^]*\/opt\/aavi-census\/grant-read\.sh[^]*; do\s+if \[ -L "\$path" \]/);
  });
});

describe("uninstall.sh text (Requirement 3.4)", () => {
  it("removes /opt/aavi-census", () => {
    expect(commandsOf("uninstall.sh")).toMatch(/^rm -rf .*\/opt\/aavi-census/m);
  });
});

describe.skipIf(isWindows)("grant-read.sh run (Requirements 2.1, 2.2, 2.4)", () => {
  const root = join(tmpdir(), `grant-read-${process.pid}`);
  const fakeBin = join(root, "bin");
  const table = join(root, "stat.table");
  const log = join(root, "setfacl.log");
  const script = join(dir, "grant-read.sh");

  const make = (name: string, body: string): void => {
    const file = join(fakeBin, name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
  };
  // One row per path: "<path> <owner> <kind>". A path with no row does not exist.
  const run = (rows: string[]) => {
    writeFileSync(table, rows.join("\n") + "\n");
    rmSync(log, { force: true });
    const result = spawnSync("/bin/sh", [script], {
      env: { PATH: fakeBin, STAT_TABLE: table, SETFACL_LOG: log },
      encoding: "utf8",
    });
    const calls = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
    return { result, calls };
  };
  const goodRows = (files: string[]): string[] => [
    ...components.slice(0, 7).map((p) => `${p} ${p === "/home" ? "root" : "ubuntu"} directory`),
    ...files.map((f) => `${data}/${f} ubuntu regular file`),
  ];

  beforeAll(() => {
    mkdirSync(fakeBin, { recursive: true });
    make(
      "stat",
      'for last; do :; done\nwhile read -r p o k; do\n  if [ "$p" = "$last" ]; then echo "$o $k"; exit 0; fi\ndone < "$STAT_TABLE"\nexit 1',
    );
    make("setfacl", 'echo "$*" >> "$SETFACL_LOG"');
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const expected = (files: string[]): string[] => [
    ...folders.map((p) => `-P -m u:aavi-census:x ${p}`),
    ...files.map((f) => `-P -m u:aavi-census:r ${data}/${f}`),
  ];

  const cases = components.flatMap((path) =>
    (["link", "foreign owner"] as const).map((kind) => [path, kind] as const),
  );
  it.each(cases)("refuses with no change when %s is a %s", (path, kind) => {
    const rows = goodRows(["census.jsonl", "fields.jsonl"]).map((row) => {
      if (!row.startsWith(`${path} `)) return row;
      return kind === "link" ? `${path} ubuntu symbolic link` : `${path} mallory directory`;
    });
    const { result, calls } = run(rows);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toBe("grant-read: refused\n");
    expect(result.stdout).toBe("");
    expect(calls).toEqual([]);
  });

  it("applies the full entry list when both census files exist", () => {
    const { result, calls } = run(goodRows(["census.jsonl", "fields.jsonl"]));
    expect(result.status).toBe(0);
    expect(calls).toEqual(expected(["census.jsonl", "fields.jsonl"]));
  });

  it("prints a fixed message and exits 1 when setfacl fails", () => {
    make("setfacl", 'echo "$*" >> "$SETFACL_LOG"\nexit 1');
    try {
      const { result } = run(goodRows(["census.jsonl"]));
      expect(result.status).toBe(1);
      expect(result.stderr).toBe("grant-read: fail acl\n");
    } finally {
      make("setfacl", 'echo "$*" >> "$SETFACL_LOG"');
    }
  });

  it("calls setfacl exactly for the folders and the census files that exist", () => {
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), (hasCensus, hasFields) => {
        const files = [...(hasCensus ? ["census.jsonl"] : []), ...(hasFields ? ["fields.jsonl"] : [])];
        const { result, calls } = run(goodRows(files));
        expect(result.status).toBe(0);
        expect(calls).toEqual(expected(files));
        expect(calls.every((c) => c.startsWith("-P "))).toBe(true);
        expect(calls.some((c) => /(^| )-\w*[nd]/.test(c.replace(/^-P /, "")))).toBe(false);
      }),
      { numRuns: 12 },
    );
  });
});

describe.skipIf(isWindows)("install.sh run installs the script (Requirements 2.5, 3.4)", () => {
  const root = join(tmpdir(), `grant-install-${process.pid}`);
  const fakeBin = join(root, "bin");
  const repo = join(root, "repo");
  const here = join(repo, "ops", "census-push");
  const log = join(root, "install.log");

  const make = (name: string, body: string): void => {
    const file = join(fakeBin, name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
  };

  beforeAll(() => {
    mkdirSync(fakeBin, { recursive: true });
    mkdirSync(here, { recursive: true });
    mkdirSync(join(repo, "dist"), { recursive: true });
    for (const name of ["install.sh", "grant-read.sh", "aavi-census-push.service", "aavi-census-push.timer"]) {
      copyFileSync(join(dir, name), join(here, name));
    }
    writeFileSync(join(repo, "dist", "census-push.mjs"), "x");
    make("id", "echo 0");
    make("stat", "echo root");
    for (const name of ["useradd", "setfacl", "systemctl"]) make(name, "true");
    make("install", `echo "$*" >> "${log}"`);
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("installs grant-read.sh as root with mode 0755 to /opt/aavi-census", () => {
    spawnSync("/bin/sh", [join(here, "install.sh")], { env: { PATH: fakeBin }, encoding: "utf8" });
    const calls = readFileSync(log, "utf8").split("\n");
    expect(calls).toContain(`-m 0755 -o root -g root ${here}/grant-read.sh /opt/aavi-census/grant-read.sh`);
  });
});
