// Covers the unit files and the install and uninstall scripts. Shell cases skip on Windows.
// Does not cover a real install, systemd, or any server command.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeRootScriptCopy } from "./helpers/rootScriptCopy.js";
import { PROCESS_TEST_TIMEOUT } from "./helpers/timeout.js";

const dir = resolve(import.meta.dirname, "..", "ops", "census-push");
const read = (name: string): string => readFileSync(join(dir, name), "utf8");
const lines = (name: string): string[] => read(name).split(/\r?\n/);
const isWindows = process.platform === "win32";

describe("service unit (Requirement 13)", () => {
  const service = lines("aavi-census-push.service");

  it.each([
    "User=aavi-census",
    "Group=aavi-census",
    "LoadCredential=db-url:/etc/aavi-census/db.url",
    "ExecStart=/usr/local/bin/node /opt/aavi-census/census-push.mjs --data /var/lib/aavi-census/staging --owner-uid 0",
    "NoNewPrivileges=yes",
    "ProtectSystem=strict",
    "ProtectHome=yes",
    "PrivateTmp=yes",
    "PrivateDevices=yes",
    "ProtectKernelTunables=yes",
    "ProtectKernelModules=yes",
    "ProtectControlGroups=yes",
    "RestrictSUIDSGID=yes",
    "LockPersonality=yes",
    "RestrictAddressFamilies=AF_INET AF_INET6",
    "CapabilityBoundingSet=",
    "SystemCallFilter=@system-service",
    "UMask=0077",
    "MemoryMax=256M",
    "TimeoutStartSec=120",
    "Type=oneshot",
  ])("holds the line %s", (line) => {
    expect(service).toContain(line);
  });

  it("holds no Environment, EnvironmentFile or MemoryDenyWriteExecute", () => {
    const text = read("aavi-census-push.service");
    expect(text).not.toMatch(/^\s*Environment/m);
    expect(text).not.toMatch(/MemoryDenyWriteExecute/);
  });
}, PROCESS_TEST_TIMEOUT);

describe("timer unit (Requirement 14)", () => {
  const timer = lines("aavi-census-push.timer");

  it.each([
    "OnCalendar=*-*-* 07:30:00 UTC",
    "OnCalendar=*-*-* 12:30:00 UTC",
    "OnBootSec=5min",
    "Persistent=true",
    "[Install]",
    "WantedBy=timers.target",
  ])("holds the line %s", (line) => {
    expect(timer).toContain(line);
  });

  it("puts WantedBy in the Install section", () => {
    expect(timer.indexOf("WantedBy=timers.target")).toBeGreaterThan(timer.indexOf("[Install]"));
  });
}, PROCESS_TEST_TIMEOUT);

describe("uninstall.sh text (Requirement 16)", () => {
  it("has a step that removes /etc/aavi-census", () => {
    expect(read("uninstall.sh")).toMatch(/^rm -rf "\$etc"/m);
    expect(read("uninstall.sh")).toMatch(/^etc=\/etc\/aavi-census$/m);
  });

  it("holds no command that reads db.url", () => {
    const commands = lines("uninstall.sh").filter((l) => !l.trim().startsWith("#"));
    expect(commands.join("\n")).not.toMatch(/db\.url/);
  });
}, PROCESS_TEST_TIMEOUT);

describe.skipIf(isWindows)("shell scripts", () => {
  const root = join(tmpdir(), `push-ops-${process.pid}`);
  const fakeBin = join(root, "bin");
  const marker = join(root, "ran.log");

  beforeAll(() => {
    mkdirSync(fakeBin, { recursive: true });
    const make = (name: string, body: string): void => {
      const file = join(fakeBin, name);
      writeFileSync(file, `#!/bin/sh\n${body}\n`);
      chmodSync(file, 0o755);
    };
    make("id", "echo 1000");
    for (const name of ["useradd", "userdel", "install", "setfacl", "systemctl", "rm"]) {
      make(name, `echo ${name} >> "${marker}"`);
    }
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  for (const name of ["install.sh", "uninstall.sh"]) {
    it(`${name} passes sh -n`, () => {
      const result = spawnSync("sh", ["-n", join(dir, name)]);
      expect(result.status).toBe(0);
    });

    it(`${name} refuses when not root and runs nothing else`, () => {
      // install.sh sets its own PATH, so it runs as a copy whose PATH line and root lines point at the fakes.
      let script = join(dir, name);
      if (name === "install.sh") {
        script = join(root, "install-copy.sh");
        const roots = { opt: join(root, "opt"), state: join(root, "state"), units: join(root, "units"), etc: join(root, "etc"), app: join(root, "app") };
        writeRootScriptCopy(join(dir, name), script, roots, fakeBin);
      }
      const result = spawnSync("/bin/sh", [script], { env: { PATH: fakeBin }, encoding: "utf8" });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/refused/);
      expect(existsSync(marker)).toBe(false);
    });
  }
}, PROCESS_TEST_TIMEOUT);
