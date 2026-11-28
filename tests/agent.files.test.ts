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
});
