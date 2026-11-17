// Does not cover: run(), the log file, failure lines, build output, or any network access.
// It only checks the pure function formatSummary from src/run.ts.
import fc from "fast-check";
import { describe, it } from "vitest";
import { formatSummary } from "../src/run.js";
import { genResult } from "./helpers/doubles.js";


const SUMMARY =
  /^(\S+) (\S+) total (\d+) lead (\d+) grr (\d+) unknown (\d+) non-lead (\d+)$/;


describe("formatSummary", () => {
  // Feature: crew-app, Property 2: Summary line holds every count and fits in 200 characters
  // **Validates: Requirements 2.4, 2.5, 7.4**
  it("holds every count, has no newline, and fits in 200 characters", () => {
    fc.assert(
      fc.property(genResult, (result) => {
        const line = formatSummary(result);
        if (line.length < 1 || line.length > 200) return false;
        if (/[\r\n]/.test(line)) return false;
        const m = SUMMARY.exec(line);
        if (m === null) return false;
        const c = result.counts;
        const expected = [
          result.source,
          result.takenAt,
          result.total,
          c.lead,
          c["galvanized-requiring-replacement"],
          c.unknown,
          c["non-lead"],
        ];
        return expected.every((value, i) =>
          typeof value === "number" ? Number(m[i + 1]) === value && m[i + 1] === String(value) : m[i + 1] === value,
        );
      }),
      { numRuns: 100 },
    );
  });
});
