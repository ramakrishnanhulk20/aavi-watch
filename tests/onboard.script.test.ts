// Text checks on scripts/onboard.sh: the lease call, --minimal-context and the read-first message.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const script = readFileSync(join(repoRoot, "scripts", "onboard.sh"), "utf8").replace(/\r\n/g, "\n");
const code = script
  .split("\n")
  .filter((l) => !l.trimStart().startsWith("#"))
  .join("\n");

const SKILL_PATH = "/home/ubuntu/.kiro/crew/apps/aavi-watch/skills/onboard-city/SKILL.md";
const LEASE_CALL = "/usr/bin/python3 -I /home/ubuntu/.kiro/crew/apps/aavi-watch/backend/lease.py write";

describe("onboard.sh lease and minimal context", () => {
  it("passes --minimal-context to kirocrew cron add", () => {
    const add = /kirocrew cron add[\s\S]*?refuse cron-add-failed/.exec(code)?.[0] ?? "";
    expect(add).toContain("--minimal-context");
  });

  it("takes the lease with the full-path form and never with -m", () => {
    expect(code).toContain(`${LEASE_CALL} "$kind" "$key" script`);
    expect(code).not.toMatch(/python3\s+(-\w+\s+)*-m\b/);
    expect(code).not.toContain("backend.lease");
  });

  it("prints held and stops when the lease call fails", () => {
    expect(code).toMatch(/if ! \/usr\/bin\/python3 -I [^\n]*lease\.py write[^\n]*; then\n\s*echo held\n\s*exit 1\n\s*fi/);
  });

  it("takes the lease before the cron add call", () => {
    expect(code.indexOf(LEASE_CALL)).toBeGreaterThan(-1);
    expect(code.indexOf(LEASE_CALL)).toBeLessThan(code.indexOf("bin/kirocrew cron add"));
  });

  it("starts both messages with the Skill_Path and the read-first instruction", () => {
    expect(code).toContain(`SKILL_PATH=${SKILL_PATH}`);
    expect(code).toContain('request="$SKILL_PATH Read this file first, then follow it. ');
    expect(code).toContain('ONBOARD $key $url"');
    expect(code).toContain('FIX $key"');
  });

  it("puts git fetch origin main after the read-first instruction and before the work instruction", () => {
    const fetchSentence = "Before anything else, run git fetch origin main and start your work from origin/main.";
    for (const work of ["ONBOARD $key $url", "FIX $key"]) {
      const line = code.split("\n").find((l) => l.includes(`${work}"`) && l.includes("request=")) ?? "";
      const skill = line.indexOf("$SKILL_PATH");
      const read = line.indexOf("Read this file first, then follow it.");
      const fetch = line.indexOf("git fetch origin main");
      expect(skill).toBeGreaterThan(-1);
      expect(read).toBeGreaterThan(skill);
      expect(fetch).toBeGreaterThan(read);
      expect(line.indexOf(work)).toBeGreaterThan(fetch);
      expect(line).toContain(fetchSentence);
    }
  });

  it("holds no fix.lock text, no LOCK_FILE and no git call", () => {
    expect(script).not.toContain("fix.lock");
    expect(script).not.toContain("LOCK_FILE");
    expect(script).not.toContain("release_lock");
    expect(script).not.toContain("fetch-failed");
    expect(code).not.toMatch(/\bgit -C\b/);
  });

  it("has no comment that starts with a digit", () => {
    const numbered = script.split("\n").filter((l) => /^\s*#\s*\d/.test(l));
    expect(numbered).toEqual([]);
  });

  it("asks the daily count from dailycap.py and keeps no count of its own", () => {
    const CAP_CALL = "/usr/bin/python3 -I /home/ubuntu/.kiro/crew/apps/aavi-watch/backend/dailycap.py check";
    expect(code).toContain(CAP_CALL);
    expect(code).not.toMatch(/\bgrep\b/);
    expect(code).not.toMatch(/\bwc\b/);
    expect(code).not.toContain("MAX_PER_DAY");
    expect(code).toMatch(/limit\) *refuse daily-limit/);
    expect(code).toMatch(/cap-unknown/);
  });

  it("names every tool by absolute path and sets PATH first", () => {
    const lines = code.split("\n");
    const firstCommand = lines.find((l) => l.trim() !== "" && !/^\s*#/.test(l));
    expect(firstCommand).toBe("PATH=/usr/bin:/bin");
    expect(code).toMatch(/\/usr\/bin\/curl -q /);
    expect(code).not.toMatch(/(^|[^/\w-])curl /m);
    expect(code).not.toMatch(/(^|[^/\w.-])python3 /m);
    expect(code).not.toMatch(/(^|[ (=])kirocrew /m);
    const pythonCalls = code.match(/\/usr\/bin\/python3 [^\n]*/g) ?? [];
    expect(pythonCalls.length).toBeGreaterThanOrEqual(2);
    for (const call of pythonCalls) expect(call).toMatch(/^\/usr\/bin\/python3 -I /);
    const crew = code.match(/\/home\/ubuntu\/\.kiro\/crew-venv-current\/bin\/kirocrew cron (add|pause|trigger|remove)/g) ?? [];
    expect(crew.length).toBe(5);
    expect(code).not.toMatch(/\.curlrc|\.netrc|\.npmrc|\.gitconfig|\.local\/bin|\.config/);
  });

  it("never removes a lease", () => {
    expect(code).not.toMatch(/agent\.lease/);
    expect(code).not.toMatch(/remove_lease/);
  });
});
