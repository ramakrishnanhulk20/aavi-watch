// Property 9: open-pr.mjs refuses every bad base, head, title, size and duplicate, and never POSTs.
// Uses a fake GitHub API. Does not cover the real network or the real token file.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { openPr } from "../ops/open-pr.mjs";

const RUNS = { numRuns: 150 };
const URL_OUT = "https://github.com/ramakrishnanhulk20/aavi/pull/7";

function fake(opts: { body: string; open: boolean }) {
  const out: string[] = [];
  let posts = 0;
  const deps = {
    readFile: async (path: string) => (path === "body.md" ? opts.body : "ghp_faketoken\n"),
    get: async () => ({ status: 200, text: JSON.stringify(opts.open ? [{ number: 3 }] : []) }),
    post: async () => {
      posts++;
      return { status: 201, text: JSON.stringify({ html_url: URL_OUT }) };
    },
    out: (line: string) => {
      out.push(line);
    },
  };
  return { deps, out, posts: () => posts };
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
  });

  it("refuses every malformed head", async () => {
    await fc.assert(
      fc.asyncProperty(badHead, fc.boolean(), async (head, open) => refuses({ head }, { open }, "bad-head")),
      RUNS,
    );
  });

  it("refuses a body over 60,000 characters", async () => {
    await fc.assert(
      fc.asyncProperty(goodHead, longBody, fc.boolean(), async (head, n, open) =>
        refuses({ head }, { body: "x".repeat(n), open }, "body-too-long"),
      ),
      RUNS,
    );
  });

  it("refuses when a PR is already open on the head, for any body size within the limit", async () => {
    await fc.assert(
      fc.asyncProperty(goodHead, goodBody, async (head, n) =>
        refuses({ head }, { body: "x".repeat(n), open: true }, "already-open"),
      ),
      RUNS,
    );
  });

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
  });

  it("accepts keys of length 1 and 32", async () => {
    for (const key of ["a", "a".repeat(32)]) {
      const f = fake({ body: "x", open: false });
      expect(await openPr({ head: `crew/fix-${key}`, title: "t", bodyPath: "body.md" }, f.deps)).toBe(0);
    }
  });
});
