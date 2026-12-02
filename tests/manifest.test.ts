// Does not cover: census behavior, build output, README text, or any network access.
// It only checks static repository files: app.json, package.json, .gitignore, .gitattributes, LICENSE.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = (name: string): string => fileURLToPath(new URL(`../${name}`, import.meta.url));
const text = (name: string): string => readFileSync(root(name), "utf8");
const json = (name: string): Record<string, unknown> => JSON.parse(text(name)) as Record<string, unknown>;
const lines = (name: string): string[] => text(name).split(/\r?\n/).map((l) => l.trim());

describe("app.json manifest", () => {
  const m = json("app.json");

  it("has exactly the specified top-level fields", () => {
    expect(Object.keys(m).sort()).toEqual(
      ["agents", "backend", "crons", "dependencies", "description", "displayName", "license", "minKiroCrewVersion", "name", "permissions", "platform", "skills", "ui", "version"].sort(),
    );
  });

  it("has the specified scalar values", () => {
    expect(m.name).toBe("aavi-watch");
    expect(m.version).toBe("0.5.0");
    expect(m.displayName).toBe("Aavi Watch");
    expect(m.description).toBe(
      "Keeps a dated daily count of every covered city's lead water line records, so a falling unknown count shows up.",
    );
    expect(m.license).toBe("MIT");
    expect(m.minKiroCrewVersion).toBe("0.13.1");
  });

  it("has the specified platform, permissions and dependencies", () => {
    expect(m.platform).toStrictEqual({ os: ["linux"] });
    expect(m.permissions).toStrictEqual({ cron: true, storage: true, network: true, api: ["/api/apps/aavi-watch"] });
    expect((m.permissions as { cron: unknown }).cron).toBe(true);
    expect(m.dependencies).toStrictEqual({ commands: ["node"] });
  });

  it("declares exactly one cron entry with all fields", () => {
    expect(m.crons).toStrictEqual([
      {
        name: "daily-census",
        cron_expr: "0 6 * * *",
        timezone: "UTC",
        command: "node ~/.kiro/crew/apps/aavi-watch/dist/census.mjs",
        timeout: 900,
        timeout_secs: 905,
        persistent_session: false,
        silent: false,
      },
    ]);
  });

  it("declares the agent, skill, ui page and backend routes", () => {
    expect(m.agents).toStrictEqual(["agents/onboarder.json"]);
    expect(m.skills).toStrictEqual(["skills/onboard-city"]);
    expect(m.ui).toStrictEqual({
      entry: "dist/index.mjs",
      pages: [{ route: "/apps/aavi-watch", label: "Aavi Watch" }],
    });
    expect(m.backend).toStrictEqual({
      hooks: {
        routes: "backend.routes:register_routes",
        on_startup: "backend.autofix:on_startup",
        on_shutdown: "backend.autofix:on_shutdown",
      },
    });
  });
});

describe("package.json", () => {
  const p = json("package.json");
  const scripts = p.scripts as Record<string, string>;
  const deps = p.dependencies as Record<string, string>;
  const devDeps = p.devDependencies as Record<string, string>;

  it("is private ESM with build and test scripts", () => {
    expect(p.private).toBe(true);
    expect(p.type).toBe("module");
    expect(typeof scripts.build).toBe("string");
    expect(scripts.build.length).toBeGreaterThan(0);
    expect(scripts.test).toBe("tsc --noEmit && vitest run");
  });

  it("carries the same version in app.json, package.json and package-lock.json", () => {
    const lock = json("package-lock.json") as { version?: string; packages: Record<string, { version?: string }> };
    const version = json("app.json").version;
    expect(p.version).toBe(version);
    expect(lock.version).toBe(version);
    expect(lock.packages[""].version).toBe(version);
  });

  it("pins @aavi/sources to the vendored tarball", () => {
    expect(deps["@aavi/sources"]).toBe("file:vendor/aavi-sources-0.11.2.tgz");
  });

  it("uses exact versions for every dependency", () => {
    const all = { ...deps, ...devDeps };
    for (const [name, version] of Object.entries(all)) {
      if (name === "@aavi/sources") continue;
      expect(version, name).toMatch(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/);
    }
  });
});

describe("repository files", () => {
  it(".gitignore lists node_modules, data/ and .env but not dist/", () => {
    const l = lines(".gitignore");
    expect(l.filter((x) => x === "node_modules")).toHaveLength(1);
    expect(l.filter((x) => x === "data/")).toHaveLength(1);
    expect(l.filter((x) => x === ".env")).toHaveLength(1);
    expect(l.some((x) => /^\/?dist\/?(\*.*)?$/.test(x))).toBe(false);
  });

  it(".gitattributes has the eol line", () => {
    expect(lines(".gitattributes")).toContain("* text=auto eol=lf");
  });

  it("LICENSE has the copyright line", () => {
    expect(lines("LICENSE")).toContain("Copyright (c) 2026 Aavi contributors");
  });
});
