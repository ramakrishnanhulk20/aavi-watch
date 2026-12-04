// Property 9: open-pr.mjs refuses every bad base, head, title, size and duplicate, and never POSTs.
// Uses a fake GitHub API. Does not cover the real network or the real token file.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { openPr } from "../ops/open-pr.mjs";
import { PROCESS_TEST_TIMEOUT } from './helpers/timeout.js';

const RUNS = { numRuns: 150 };
const URL_OUT = "https://github.com/ramakrishnanhulk20/aavi/pull/7";

type CompareFile = { filename: string; status?: string; previous_filename?: string };
type Compare = { status: number; text: string };

// The default compare answer changes exactly the head's own spec, which both kinds of head accept.
function goodCompare(head: string): Compare {
  const key = head.replace(/^crew\/(onboard|fix)-/, "");
  const files: CompareFile[] = [{ filename: `packages/sources/sources/${key}.json`, status: "added" }];
  return { status: 200, text: JSON.stringify({ files }) };
}

function fake(opts: { body: string; open: boolean; compare?: (head: string) => Compare }) {
  const out: string[] = [];
  const urls: string[] = [];
  let posts = 0;
  const deps = {
    readFile: async (path: string) => (path === "body.md" ? opts.body : "ghp_faketoken\n"),
    get: async (url: string) => {
      urls.push(url);
      const marker = "/compare/main...";
      if (url.includes(marker)) {
        const head = decodeURIComponent(url.slice(url.indexOf(marker) + marker.length));
        return (opts.compare ?? goodCompare)(head);
      }
      return { status: 200, text: JSON.stringify(opts.open ? [{ number: 3 }] : []) };
    },
    post: async () => {
      posts++;
      return { status: 201, text: JSON.stringify({ html_url: URL_OUT }) };
    },
    out: (line: string) => {
      out.push(line);
    },
  };
  return { deps, out, urls, posts: () => posts };
}

const kind = fc.constantFrom("onboard", "fix");
const goodKey = fc
  .tuple(
    fc.constantFrom(..."abcdefghijklmnopqrstuvwxyz".split("")),
    fc.array(fc.constantFrom(..."abcdefghijklmnopqrstuvwxyz0123456789".split("")), { maxLength: 31 }),
  )
  .map(([first, rest]) => first + rest.join(""));
const badKey = fc.oneof(
  goodKey.map((k) => `a-${k}`.slice(0, 20)),
  goodKey.map((k) => `1${k}`),
  goodKey.map((k) => `A${k}`),
  goodKey.map((k) => `a${k}`.padEnd(33, "x").slice(0, 33)),
  fc.constant(""),
  goodKey.map((k) => `${k}\n`),
);
const goodHead = fc.tuple(kind, goodKey).map(([k, key]) => `crew/${k}-${key}`);
const badHead = fc.tuple(kind, badKey).map(([k, key]) => `crew/${k}-${key}`);
const goodBody = fc.integer({ min: 0, max: 60000 });
const longBody = fc.integer({ min: 60001, max: 60500 });

async function refuses(
  input: { base?: string; head: string; title?: string },
  opts: { body?: string; open?: boolean },
  expected: string,
) {
  const f = fake({ body: opts.body ?? "x", open: opts.open ?? false });
  const code = await openPr({ title: "Add city", bodyPath: "body.md", ...input }, f.deps);
  expect(code).toBe(1);
  expect(f.posts()).toBe(0);
  expect(f.out).toEqual([`open-pr: fail ${expected}`]);
}

describe("open-pr refusals (Property 9)", () => {
  it("refuses any base other than main", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string().filter((b) => b !== "main"),
        goodHead,
        fc.boolean(),
        async (base, head, open) => refuses({ base, head }, { open }, "bad-base"),
      ),
      RUNS,
    );
  }, PROCESS_TEST_TIMEOUT);

  it("refuses every malformed head", async () => {
    await fc.assert(
      fc.asyncProperty(badHead, fc.boolean(), async (head, open) => refuses({ head }, { open }, "bad-head")),
      RUNS,
    );
  }, PROCESS_TEST_TIMEOUT);

  it("refuses a body over 60,000 characters", async () => {
    await fc.assert(
      fc.asyncProperty(goodHead, longBody, fc.boolean(), async (head, n, open) =>
        refuses({ head }, { body: "x".repeat(n), open }, "body-too-long"),
      ),
      RUNS,
    );
  }, PROCESS_TEST_TIMEOUT);

  it("refuses when a PR is already open on the head, for any body size within the limit", async () => {
    await fc.assert(
      fc.asyncProperty(goodHead, goodBody, async (head, n) =>
        refuses({ head }, { body: "x".repeat(n), open: true }, "already-open"),
      ),
      RUNS,
    );
  }, PROCESS_TEST_TIMEOUT);

  it("posts once and prints only the PR URL for valid input", async () => {
    await fc.assert(
      fc.asyncProperty(goodHead, goodBody, async (head, n) => {
        const f = fake({ body: "x".repeat(n), open: false });
        const code = await openPr({ head, title: "Add city", bodyPath: "body.md" }, f.deps);
        expect(code).toBe(0);
        expect(f.posts()).toBe(1);
        expect(f.out).toEqual([URL_OUT]);
      }),
      RUNS,
    );
  }, PROCESS_TEST_TIMEOUT);

  it("accepts keys of length 1 and 32", async () => {
    for (const key of ["a", "a".repeat(32)]) {
      const f = fake({ body: "x", open: false });
      expect(await openPr({ head: `crew/fix-${key}`, title: "t", bodyPath: "body.md" }, f.deps)).toBe(0);
    }
  });
});

describe("open-pr scope check against the compare", () => {
  const SPEC = "packages/sources/sources/lyon.json";
  const FIX = "packages/sources/test/fixtures/lyon/a.json";
  const reply = (files: CompareFile[]) => () => ({ status: 200, text: JSON.stringify({ files }) });

  async function run(head: string, compare: (head: string) => Compare) {
    const f = fake({ body: "x", open: false, compare });
    const code = await openPr({ head, title: "t", bodyPath: "body.md" }, f.deps);
    return { code, out: f.out, posts: f.posts(), urls: f.urls };
  }

  async function expectRefused(head: string, compare: (head: string) => Compare, kind: string) {
    const r = await run(head, compare);
    expect(r.code).toBe(1);
    expect(r.posts).toBe(0);
    expect(r.out).toEqual([`open-pr: fail ${kind}`]);
  }

  it("refuses a fix that only changes fixtures", async () => {
    await expectRefused("crew/fix-lyon", reply([{ filename: FIX, status: "modified" }]), "no-spec-change");
  });

  it("accepts a fix with the spec and fixtures", async () => {
    const r = await run(
      "crew/fix-lyon",
      reply([
        { filename: SPEC, status: "modified" },
        { filename: FIX, status: "added" },
      ]),
    );
    expect(r.code).toBe(0);
    expect(r.posts).toBe(1);
  });

  it("refuses an onboard whose spec is modified or absent", async () => {
    await expectRefused("crew/onboard-lyon", reply([{ filename: SPEC, status: "modified" }]), "no-spec-change");
    await expectRefused("crew/onboard-lyon", reply([{ filename: FIX, status: "added" }]), "no-spec-change");
    await expectRefused("crew/onboard-lyon", reply([]), "no-spec-change");
  });

  it("accepts an onboard that adds the spec", async () => {
    const r = await run("crew/onboard-lyon", reply([{ filename: SPEC, status: "added" }, { filename: FIX, status: "added" }]));
    expect(r.code).toBe(0);
    expect(r.posts).toBe(1);
  });

  it("refuses a file outside the city, a lookalike prefix and a rename from outside", async () => {
    const spec = { filename: SPEC, status: "modified" };
    await expectRefused("crew/fix-lyon", reply([spec, { filename: "README.md" }]), "out-of-scope");
    await expectRefused("crew/fix-lyon", reply([spec, { filename: "packages/sources/test/fixtures/lyonx/a.json" }]), "out-of-scope");
    await expectRefused("crew/fix-lyon", reply([spec, { filename: "packages/sources/sources/other.json" }]), "out-of-scope");
    await expectRefused(
      "crew/fix-lyon",
      reply([spec, { filename: FIX, status: "renamed", previous_filename: "src/old.ts" }]),
      "out-of-scope",
    );
  });

  it("refuses when the compare fails, is not JSON, lacks files, or lists 300 files", async () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ filename: `${FIX}${i}`, status: "added" }));
    await expectRefused("crew/fix-lyon", () => ({ status: 404, text: "{}" }), "request-failed");
    await expectRefused("crew/fix-lyon", () => ({ status: 200, text: "not json" }), "request-failed");
    await expectRefused("crew/fix-lyon", () => ({ status: 200, text: "{}" }), "request-failed");
    await expectRefused("crew/fix-lyon", reply([{ filename: SPEC }, ...many]), "request-failed");
    const f = fake({ body: "x", open: false });
    f.deps.get = async (url: string) => {
      if (url.includes("/compare/")) throw new Error("network down https://x");
      return { status: 200, text: "[]" };
    };
    expect(await openPr({ head: "crew/fix-lyon", title: "t", bodyPath: "body.md" }, f.deps)).toBe(1);
    expect(f.out).toEqual(["open-pr: fail request-failed"]);
    expect(f.posts()).toBe(0);
  });

  it("compares main with the validated head, and a request body key cannot change it", async () => {
    const f = fake({ body: "x", open: false, compare: reply([{ filename: SPEC, status: "modified" }]) });
    const input = { head: "crew/fix-lyon", title: "t", bodyPath: "body.md", key: "paris", spec: "other" };
    expect(await openPr(input as never, f.deps)).toBe(0);
    const compares = f.urls.filter((u) => u.includes("/compare/"));
    expect(compares).toEqual(["https://api.github.com/repos/ramakrishnanhulk20/aavi/compare/main...crew/fix-lyon"]);
  });
});
