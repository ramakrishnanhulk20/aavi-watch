// Covers Property 5: day selection against a plain model of earliest success, else earliest failure.
// Does not cover the file reader, the database or the output.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CENSUS } from '../src/push/rows.js';
import { PROCESS_TEST_TIMEOUT } from './helpers/timeout.js';
import {
  SOURCE_KEYS,
  censusFailureLine,
  censusLine,
  lastUsableDayOffset,
  stampAt,
} from './helpers/pushDoubles.js';

// Feature: census-push, Property 5: Day selection
// **Validates: Requirements 8.1, 8.2, 18.11**

const MAX_DAY = Math.max(0, Math.min(4, lastUsableDayOffset() - 1));
const SOURCES = SOURCE_KEYS.slice(0, 3);

interface Entry {
  source: string;
  day: number;
  second: number;
  success: boolean;
  lead: number;
}

const entryArb = fc.record({
  source: fc.constantFrom(...SOURCES),
  day: fc.integer({ min: 0, max: MAX_DAY }),
  second: fc.integer({ min: 0, max: 86_399 }),
  success: fc.boolean(),
  lead: fc.integer({ min: 0, max: 50 }),
});

// Each entry gets its own instant, so "earliest" is never a tie.
const entriesArb = fc
  .array(entryArb, { minLength: 1, maxLength: 40 })
  .map((all) => {
    const seen = new Set<string>();
    return all.filter((e) => {
      const key = `${e.source}|${e.day}|${e.second}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  });

function lineOf(e: Entry): string {
  const takenAt = stampAt(e.day, Math.floor(e.second / 3600), Math.floor((e.second % 3600) / 60), e.second % 60);
  return e.success
    ? censusLine({ source: e.source, takenAt, counts: [e.lead, 1, 2, 3] })
    : censusFailureLine({ source: e.source, takenAt });
}

function parsed(line: string) {
  const result = CENSUS.parse(line);
  if (!result.ok) throw new Error(`generated line refused: ${result.reason}`);
  return result.row;
}

describe('Property 5: Day selection', () => {
  it('keeps the earliest success per source and day, else the earliest failure', () => {
    fc.assert(
      fc.property(entriesArb, fc.integer(), (entries, seed) => {
        // Shuffle deterministically so file order is not time order.
        const shuffled = [...entries].sort((a, b) => ((a.second * 31 + seed) % 97) - ((b.second * 31 + seed) % 97));
        const lines = shuffled.map(lineOf);
        const rows = lines.map(parsed);

        const model = new Map<string, (typeof rows)[number]>();
        for (const row of rows) {
          const key = `${row.source}|${row.day}`;
          const held = model.get(key);
          const heldOk = held?.status === 'ok';
          const rowOk = row.status === 'ok';
          if (
            !held ||
            (rowOk && !heldOk) ||
            (rowOk === heldOk && (row.takenAt as string) < (held.takenAt as string))
          ) {
            model.set(key, row);
          }
        }

        const picked = CENSUS.pick(lines);
        expect(picked.length).toBe(model.size);
        const byKey = new Map(picked.map((r) => [`${r.source}|${r.day}`, r]));
        expect(byKey.size).toBe(model.size);
        for (const [key, expected] of model) {
          expect(byKey.get(key)).toEqual(expected);
        }
      }),
      { numRuns: 200 },
    );
  }, PROCESS_TEST_TIMEOUT);
});
