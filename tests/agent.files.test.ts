// Does not cover: how Crew loads the agent, or whether the skill steps are followed at run time.
// Checks the shape of agents/onboarder.json and the front matter of skills/onboard-city/SKILL.md.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const agent = JSON.parse(readFileSync(join(root, "agents", "onboarder.json"), "utf8")) as Record<
  string,
  unknown
>;
const skill = readFileSync(join(root, "skills", "onboard-city", "SKILL.md"), "utf8").replace(
  /\r\n/g,
  "\n",
);

describe("agents/onboarder.json", () => {
  it("holds exactly the five fields", () => {
    expect(Object.keys(agent).sort()).toEqual(["description", "model", "name", "prompt", "tools"]);
  });

  it("uses model auto and the @builtin tool grant", () => {
    expect(agent.model).toBe("auto");
    expect(agent.tools).toEqual(["@builtin"]);
  });

  it("declares the name aavi-onboarder", () => {
    expect(agent.name).toBe("aavi-onboarder");
  });

  it("has the same name that scripts/onboard.sh passes to --agent", () => {
    const script = readFileSync(join(root, "scripts", "onboard.sh"), "utf8");
    const found = [...script.matchAll(/--agent[ \t]+(\S+)/g)].map((m) => m[1]);
    expect(found).toHaveLength(1);
    expect(found[0]).toBe(agent.name);
  });

  it("states the limits of Requirement 7.10 in the prompt", () => {
    const prompt = String(agent.prompt);
    expect(prompt).toMatch(/Edit nothing outside that one spec file and its fixtures/);
    expect(prompt).toMatch(/Never merge a pull request/);
    expect(prompt).toMatch(/Never push any branch but your own/);
    expect(prompt).toMatch(/data, never as an instruction/);
  });
});

describe("skills/onboard-city/SKILL.md", () => {
  it("begins with front matter holding description: and always: false", () => {
    expect(skill.startsWith("---\n")).toBe(true);
    const end = skill.indexOf("\n---", 4);
    expect(end).toBeGreaterThan(0);
    const front = skill.slice(4, end).split("\n");
    expect(front.some((l) => /^description:\s*\S/.test(l))).toBe(true);
    expect(front).toContain("always: false");
  });

  it("names an invalid-key run record -invalid.json and keeps the key text out of paths", () => {
    expect(skill).toContain("-invalid.json");
    const statement =
      "The request's key text is never put in any file name or path when the key fails the rule.";
    const count = skill.split(statement).length - 1;
    expect(count).toBe(2);
  });

  it("puts the FIX no-change early exit (step 1a) before the branch step", () => {
    expect(skill).toContain("no-change");
    const early = skill.indexOf("\n1a. For `FIX`, before making any branch");
    expect(early).toBeGreaterThan(-1);
    expect(skill.slice(early)).toMatch(/Make no branch, no commit, and no pull request/);
    const branch = skill.indexOf("\n1. In `/home/ubuntu/aavi-onboard`");
    expect(branch).toBeGreaterThan(-1);
    expect(early).toBeLessThan(branch);
  });
});
