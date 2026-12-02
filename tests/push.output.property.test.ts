// Covers Property 8: output holds no planted marker and no part of the connection string.
// Does not cover the real database or the fixed text of each line.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { runPosix } from './helpers/pushGen.js';
import {
  SOURCE_KEYS,
  censusFailureLine,
  censusLine,
  fakeDb,
  fieldFailureLine,
  fieldsLine,
  jsonl,
  stampAt,
  unknownSource,
} from './helpers/pushDoubles.js';

// **Property 8: Output holds no content**
// **Validates: Requirements 5.6, 11.1, 11.2, 11.4, 18.4, 18.5**

const SUMMARY =
  /^(census|fields)\.jsonl lines \d+ refused (0|[a-z][a-z0-9-]*=\d+(,[a-z][a-z0-9-]*=\d+)*(,\+\d+)?|\+\d*) pending \d+ inserted \d+ existing \d+ differs \d+ capped \d+ skipped \d+( refused-sources ([a-z][a-z0-9]*=[a-z][a-z0-9-]*,?)*(\+\d+)?)?$/;
const DIFFERS = /^differs [a-z][a-z0-9]{0,31} \d{4}-\d{2}-\d{2}( later-ok)?$/;
const FAIL = /^census-push: fail (usage|no-credential|bad-credential|db-error|unexpected)( (census|fields)\.jsonl)?$/;
const REFUSED = /^(census|fields)\.jsonl refused [a-z][a-z0-9-]*$/;
const USAGE = /^census-push: usage$/;
const ALLOWED = [SUMMARY, DIFFERS, FAIL, REFUSED, USAGE];

const markerArb = fc.stringMatching(/^[A-Z][A-Za-z0-9]{11}$/);

/** Adds the marker as an extra key, so the line stays valid JSON that the parser may accept or refuse. */
function plant(line: string, marker: string): string {
  try {
    const bag = JSON.parse(line) as Record<string, unknown>;
    bag.note = marker;
    return JSON.stringify(bag);
  } catch {
    return line + marker;
  }
}

describe('push output', () => {
  it('holds no planted marker and no part of the connection string', async () => {
    await fc.assert(
      fc.asyncProperty(
        markerArb,
        fc.constantFrom('insert', 'select', 'any', 'none'),
        fc.boolean(),
        async (marker, dbMode, finalNewline) => {
          const [a, b] = SOURCE_KEYS;
          const longLine = JSON.stringify({
            source: a,
            takenAt: stampAt(1),
            note: marker + 'y'.repeat(70_000),
          });
          const census = [
            plant(censusLine({ source: a, takenAt: stampAt(0) }), marker),
            plant(censusFailureLine({ source: b, takenAt: stampAt(0) }), marker),
            plant(unknownSource(censusLine({ source: a, takenAt: stampAt(2) })), marker),
            longLine,
            plant(censusLine({ source: b, takenAt: stampAt(3) }), marker),
          ];
          const fields = [
            plant(fieldsLine({ source: a, takenAt: stampAt(0) }), marker),
            plant(fieldFailureLine({ source: b, takenAt: stampAt(0) }), marker),
            plant(unknownSource(fieldsLine({ source: a, takenAt: stampAt(2) })), marker),
            marker + ' {not json',
          ];
          const user = `user${marker}`;
          const password = `pw${marker}`;
          const host = `host${marker.toLowerCase()}.example.test`;
          const database = `db${marker}`;
          const credential = `postgres://${user}:${password}@${host}/${database}?sslmode=disable`;
          const parts = [credential, user, password, host, database, marker];

          const db =
            dbMode === 'none'
              ? fakeDb()
              : fakeDb({ throwWith: [marker, ...parts].join(' '), throwOn: dbMode });
          const result = await runPosix(
            { census: jsonl(census, finalNewline), fields: jsonl(fields, finalNewline) },
            { db, credential },
          );

          const lines = [...result.out, ...result.stdout, ...result.stderr].flatMap((chunk) =>
            chunk.split('\n').filter((l) => l !== ''),
          );
          for (const line of lines) {
            for (const part of parts) expect(line).not.toContain(part);
            expect(ALLOWED.some((re) => re.test(line))).toBe(true);
          }
          expect(lines.length).toBeGreaterThan(0);
        },
      ),
      { numRuns: 200 },
    );
  }, 60_000);
});
