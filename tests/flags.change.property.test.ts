// Covers the one rule for "this flag names a change" (Property 45), against the fixture shared with Python.
// Does not cover how the view or the Python chooser use it.
import { readFileSync } from "node:fs";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { flagNamesChange, setCountDropFlag } from "../src/flags.js";
import type { Files } from "../src/run.js";
import { PROCESS_TEST_TIMEOUT } from './helpers/timeout.js';

interface Case {
  name: string;
  record: unknown;
  expected: boolean;
}

const cases = JSON.parse(readFileSync(new URL("./fixtures/flag-change-cases.json", import.meta.url), "utf8")) as Case[];

const namesArb = fc.array(fc.string({ maxLength: 6 }), { maxLength: 3 });
const hashArb = fc.constantFrom("a", "b", "c");

describe("flagNamesChange", () => {
  // Feature: crew-fixes-2, Property 45: names_change and flagNamesChange agree on every case
  // **Validates: Requirements 20.1, 20.2, 20.3, 20.4**
  it("gives the fixture's answer for every case", () => {
    expect(cases.length).toBeGreaterThanOrEqual(15);
    for (const c of cases) expect(flagNamesChange(c.record), c.name).toBe(c.expected);
  });

  it("never throws for any JSON value", () => {
    fc.assert(fc.property(fc.jsonValue(), (v) => typeof flagNamesChange(v) === "boolean"), { numRuns: 200 });
  }, PROCESS_TEST_TIMEOUT);

  it("with a changedCodes list, only the four lists decide", () => {
    fc.assert(
      fc.property(hashArb, hashArb, namesArb, namesArb, namesArb, namesArb, (oldHash, newHash, added, removed, changedTypes, changedCodes) => {
        const record = { since: "s", oldHash, newHash, added, removed, changedTypes, changedCodes };
        const any = [added, removed, changedTypes, changedCodes].some((l) => l.length > 0);
        expect(flagNamesChange(record)).toBe(any);
      }),
      { numRuns: 150 },
    );
  }, PROCESS_TEST_TIMEOUT);

  it("with no changedCodes list, only the two hashes decide", () => {
    fc.assert(
      fc.property(hashArb, hashArb, namesArb, namesArb, namesArb, (oldHash, newHash, added, removed, changedTypes) => {
        const record = { since: "s", oldHash, newHash, added, removed, changedTypes };
        expect(flagNamesChange(record)).toBe(oldHash !== newHash);
      }),
      { numRuns: 150 },
    );
  }, PROCESS_TEST_TIMEOUT);
});

describe("setCountDropFlag", () => {
  const drop = {
    kind: "count-drop" as const,
    since: "2026-11-21",
    drops: [{ count: "lead" as const, before: 10, after: 1, beforeDay: "2026-11-20", afterDay: "2026-11-21" }],
  };

  function memory(initial: unknown): { files: Files; read: () => Record<string, unknown> } {
    let text = JSON.stringify(initial) + "\n";
    const files = {
      read: async () => text,
      write: async (_p: string, t: string) => {
        text = t;
      },
    } as unknown as Files;
    return { files, read: () => JSON.parse(text) as Record<string, unknown> };
  }

  it("keeps a 0.5.0 field flag whose hashes differ and whose lists are empty", async () => {
    const field = { since: "s", oldHash: "a", newHash: "b", added: [], removed: [], changedTypes: [] };
    const m = memory({ k: field });
    await setCountDropFlag(m.files, "flags.json", "k", drop);
    expect(m.read().k).toEqual(field);
  });

  it("replaces a field flag that names no change", async () => {
    const field = { since: "s", oldHash: "a", newHash: "a", added: [], removed: [], changedTypes: [] };
    const m = memory({ k: field });
    await setCountDropFlag(m.files, "flags.json", "k", drop);
    expect(m.read().k).toEqual(drop);
  });
});
