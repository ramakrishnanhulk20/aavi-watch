// Covers Property 6: the row cap keeps the latest days and counts what it drops.
// Does not cover parsing, the database or the output line.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MAX_ROWS, capRows } from "../src/push/pick.js";
import { PROCESS_TEST_TIMEOUT } from './helpers/timeout.js';

interface Row {
  id: number;
  source: string;
  day: string;
}

const keyOf = (row: Row) => ({ source: row.source, day: row.day });

// Few distinct days and sources, so that many rows tie on the day and the tie-break is exercised.
const rowSets = fc
  .array(
    fc.record({
      source: fc.constantFrom("a", "b", "c", "d", "e", "f"),
      day: fc.integer({ min: 1, max: 40 }).map((d) => `2025-01-${String(d).padStart(2, "0")}`),
    }),
    { minLength: 0, maxLength: 2_500 },
  )
  .map((rows) => rows.map((row, id): Row => ({ id, ...row })));

describe("Property 6: The cap keeps the latest days", () => {
  /** **Validates: Requirements 8.4, 8.5, 8.7** */
  it("keeps at most 2,000 rows, the latest days, ties by source ascending, and counts the dropped", () => {
    fc.assert(
      fc.property(rowSets, (rows) => {
        const { kept, capped } = capRows(rows, keyOf);

        expect(kept.length).toBe(Math.min(rows.length, MAX_ROWS));
        expect(kept.length).toBeLessThanOrEqual(2_000);

        const keptIds = new Set(kept.map((row) => row.id));
        expect(keptIds.size).toBe(kept.length);
        const dropped = rows.filter((row) => !keptIds.has(row.id));
        expect(capped).toBe(dropped.length);

        for (const row of kept) expect(rows).toContain(row);

        if (dropped.length > 0) {
          const oldestKept = kept.reduce((min, row) => (row.day < min ? row.day : min), kept[0]!.day);
          for (const gone of dropped) {
            expect(gone.day <= oldestKept).toBe(true);
          }
          for (const gone of dropped) {
            for (const keep of kept) {
              if (keep.day === gone.day) expect(keep.source <= gone.source).toBe(true);
            }
          }
        }
      }),
      { numRuns: 200 },
    );
  }, PROCESS_TEST_TIMEOUT);
});
