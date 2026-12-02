// Preservation for the census push read access fix: the unit, the timer, the install refusals
// and uninstall stay as they were. Text checks only, so they run on every platform.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

const dir = resolve(import.meta.dirname, "..", "ops", "census-push");
const read = (name: string): string => readFileSync(join(dir, name), "utf8");
const lines = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "");

const pinnedUnit = [
  "[Unit]",
  "Description=Push the Aavi census rows into the website store",
  "Wants=network-online.target",
  "After=network-online.target",
  "[Service]",
  "Type=oneshot",
  "User=aavi-census",
  "Group=aavi-census",
  "LoadCredential=db-url:/etc/aavi-census/db.url",
  "ExecStart=/usr/local/bin/node /opt/aavi-census/census-push.mjs --data /home/ubuntu/.kiro/crew/apps/aavi-watch/data --owner-uid 1000",
  "NoNewPrivileges=yes",
  "ProtectSystem=strict",
  "ProtectHome=read-only",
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
];

const pinnedTimer = [
  "[Unit]",
  "Description=Push the Aavi census rows twice a day",
  "[Timer]",
  "OnCalendar=*-*-* 07:30:00 UTC",
  "OnCalendar=*-*-* 12:30:00 UTC",
  "OnBootSec=5min",
  "Persistent=true",
  "[Install]",
  "WantedBy=timers.target",
];

describe("push unit preservation (Requirements 3.1, 3.5)", () => {
  const unitLines = lines(read("aavi-census-push.service"));

  it("holds every pinned line", () => {
    fc.assert(
      fc.property(fc.constantFrom(...pinnedUnit), (line) => {
        expect(unitLines).toContain(line);
      }),
      { numRuns: pinnedUnit.length * 2 },
    );
  });

  it("has User= and Group= once each", () => {
    expect(unitLines.filter((l) => l.startsWith("User="))).toEqual(["User=aavi-census"]);
    expect(unitLines.filter((l) => l.startsWith("Group="))).toEqual(["Group=aavi-census"]);
  });

  it("differs from the pin only by ExecStartPre lines", () => {
    const extra = unitLines.filter((l) => !pinnedUnit.includes(l));
    expect(extra.every((l) => l.startsWith("ExecStartPre="))).toBe(true);
  });

  it("keeps the sandbox lines and adds no capability", () => {
    expect(unitLines).toContain("CapabilityBoundingSet=");
    expect(unitLines).toContain("NoNewPrivileges=yes");
    expect(unitLines.some((l) => /^AmbientCapabilities=/.test(l))).toBe(false);
  });
});

describe("timer preservation (Requirement 3.5)", () => {
  it("is exactly the pinned lines", () => {
    expect(lines(read("aavi-census-push.timer"))).toEqual(pinnedTimer);
  });
});

describe("install.sh refusal preservation (Requirement 3.3)", () => {
  const install = read("install.sh");

  it("keeps the short refusal messages", () => {
    for (const msg of [
      "install: refused, run as root",
      "install: refused, the folder is not owned by root",
      "install: refused, a link is in the way",
      "install: refused, dist/census-push.mjs is missing",
    ]) {
      expect(install).toContain(msg);
    }
  });

  it("keeps the link check on the program and data paths", () => {
    expect(install).toContain('[ -L "$path" ]');
    expect(install).toContain('"$program" "$data" "$data/census.jsonl" "$data/fields.jsonl"');
  });

  it("sets no default ACL and grants nothing beyond x and r", () => {
    const grants = install.match(/setfacl[^\n]*/g) ?? [];
    for (const g of grants) {
      expect(g).not.toMatch(/\s-d\b/);
      expect(g).not.toMatch(/u:aavi-census:(?![xr]\b)\w/);
    }
  });
});

describe("uninstall.sh preservation (Requirement 3.4)", () => {
  const uninstall = read("uninstall.sh");

  it("removes the program and credential folders", () => {
    expect(uninstall).toContain("rm -rf /opt/aavi-census");
    expect(uninstall).toContain("rm -rf /etc/aavi-census");
  });

  it("removes the ACL entries and the units", () => {
    expect(uninstall).toContain("setfacl -x u:aavi-census");
    expect(uninstall).toContain("systemctl disable --now aavi-census-push.timer");
    expect(uninstall).toContain("/etc/systemd/system/aavi-census-push.service");
  });

  it("never reads the database url", () => {
    const commands = lines(uninstall).filter((l) => !l.startsWith("#"));
    expect(commands.some((l) => /\b(cat|source|\.)\s+\S*db\.url/.test(l))).toBe(false);
    expect(commands.some((l) => /<\s*\S*db\.url/.test(l))).toBe(false);
  });
});
