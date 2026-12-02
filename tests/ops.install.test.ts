// Covers the limits of ops/census-push/install.sh: root-owned folder, link refusal, read access
// on the two census files only. Shell cases skip on Windows. Does not run a real install.
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const realDir = resolve(import.meta.dirname, "..", "ops", "census-push");
const script = readFileSync(join(realDir, "install.sh"), "utf8");
const commands = script
  .split(/\r?\n/)
  .filter((l) => !l.trim().startsWith("#"))
  .join("\n");
const grantCommands = readFileSync(join(realDir, "grant-read.sh"), "utf8")
  .split(/\r?\n/)
  .filter((l) => !l.trim().startsWith("#"))
  .join("\n");
const isWindows = process.platform === "win32";

describe("install.sh text (Requirements 9.1, 9.2)", () => {
  it("sets no default ACL", () => {
    expect(commands).not.toMatch(/setfacl\s+(-\w+\s+)*-d\b/);
    expect(commands).not.toMatch(/setfacl\s+-\w*d\w*/);
  });

  it("grants read on the two census files only", () => {
    const grants = grantCommands.split("\n").filter((l) => /setfacl.*u:aavi-census:r\b/.test(l));
    expect(grants).toHaveLength(1);
    expect(grants[0]).toContain('"$data/$name"');
    expect(grantCommands).toMatch(/for name in census\.jsonl fields\.jsonl; do/);
  });

  it("gives the data folder traverse access only", () => {
    expect(grantCommands).toMatch(/for dir in [^;]*"\$data"; do\s+setfacl -P -m u:aavi-census:x "\$dir"/);
    expect(grantCommands).not.toMatch(/u:aavi-census:rx?\s+"\$(data|dir)"/);
  });

  it("keeps no setfacl line of its own", () => {
    expect(commands).not.toMatch(/setfacl/);
  });
});

describe.skipIf(isWindows)("install.sh run (Requirements 9.3, 9.4)", () => {
  const root = join(tmpdir(), `ops-install-${process.pid}`);
  const fakeBin = join(root, "bin");
  const repo = join(root, "repo");
  const installer = join(repo, "ops", "census-push", "install.sh");
  const marker = join(root, "ran.log");

  const make = (name: string, body: string): void => {
    const file = join(fakeBin, name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
  };
  const run = (owner: string) =>
    spawnSync("/bin/sh", [installer], { env: { PATH: fakeBin, STAT_OWNER: owner }, encoding: "utf8" });

  beforeAll(() => {
    mkdirSync(fakeBin, { recursive: true });
    mkdirSync(join(repo, "ops", "census-push"), { recursive: true });
    mkdirSync(join(repo, "dist"), { recursive: true });
    copyFileSync(join(realDir, "install.sh"), installer);
    for (const unit of ["aavi-census-push.service", "aavi-census-push.timer"]) {
      copyFileSync(join(realDir, unit), join(repo, "ops", "census-push", unit));
    }
    make("id", "echo 0");
    make("stat", 'echo "$STAT_OWNER"');
    for (const name of ["useradd", "install", "setfacl", "systemctl"]) {
      make(name, `echo ${name} >> "${marker}"`);
    }
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("refuses when its folder is not owned by root", () => {
    writeFileSync(join(repo, "dist", "census-push.mjs"), "x");
    rmSync(marker, { force: true });
    const result = run("ubuntu");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/refused/);
    expect(existsSync(marker)).toBe(false);
  });

  it("refuses when a link sits at the program path", () => {
    const target = join(root, "elsewhere.mjs");
    writeFileSync(target, "x");
    rmSync(join(repo, "dist", "census-push.mjs"), { force: true });
    symlinkSync(target, join(repo, "dist", "census-push.mjs"));
    rmSync(marker, { force: true });
    const result = run("root");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/refused, a link/);
    expect(result.stderr).not.toContain(target);
    expect(existsSync(marker)).toBe(false);
  });
});
