// Covers Property 18: the differs line carries the later-ok marker if and only if a stored row with
// status ok and a later taken_at exists, and a differing row is never changed.
// Does not cover the example cases or the missing-key error.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CENSUS_TABLE, FIELDS_TABLE, parseCensusLine, parseFieldsLine, rowValues } from '@aavi/sources';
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
} from './helpers/pushDoubles.js';

type Def = { name: string; columns: readonly string[] };

// Each change gives a stored row that the package still accepts and that differs from the file row
// in one column. A count change moves the total with it, because stored counts must add up.
type Change = Record<string, unknown>;

function changes(isCensus: boolean, failure: boolean, v: Record<string, unknown>): Change[] {
  const takenAt = { taken_at: new Date(Date.parse(String(v.taken_at)) + 1000).toISOString() };
  if (isCensus && failure) {
    return [
      takenAt,
      { status: v.status === 'feed-error' ? 'bad-json' : 'feed-error' },
      { version: '0.10.0' },
      { basis: 'city class' },
    ];
  }
  if (isCensus) {
    return [
      takenAt,
      { version: '0.10.1' },
      { basis: v.basis === 'city class' ? 'combined sides' : 'city class' },
      { lead: Number(v.lead) + 1, total: Number(v.total) + 1 },
    ];
  }
  if (failure) return [takenAt];
  return [
    takenAt,
    { field_count: Number(v.field_count) + 1 },
    { fields_hash: String(v.fields_hash).startsWith('0') ? '1'.repeat(64) : '0'.repeat(64) },
  ];
}
const scenario = fc.record({
  table: fc.constantFrom('census', 'fields'),
  failure: fc.boolean(),
  source: fc.integer({ min: 0, max: 2 }),
  day: fc.integer({ min: 0, max: 5 }),
  hour: fc.integer({ min: 0, max: 22 }),
  lead: fc.integer({ min: 0, max: 500 }),
  unknown: fc.integer({ min: 0, max: 500 }),
  differ: fc.boolean(),
  pick: fc.nat(),
});

describe('differing rows (Property 18)', () => {
  // **Validates: Requirements 10.1, 10.2, 10.3, 10.4**
  it('reports a differing stored row, prints nothing for an equal one, and never sends anything but INSERT and SELECT', async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async (s) => {
        const source = SOURCE_KEYS[s.source];
        const takenAt = stampAt(s.day, s.hour);
        const isCensus = s.table === 'census';
        const def = (isCensus ? CENSUS_TABLE : FIELDS_TABLE) as Def;
        const line = isCensus
          ? s.failure
            ? censusFailureLine({ source, takenAt })
            : censusLine({ source, takenAt, counts: [s.lead, 0, s.unknown, 1] })
          : s.failure
            ? fieldFailureLine({ source, takenAt })
            : fieldsLine({
                source,
                takenAt,
                fields: [{ name: `f${s.lead}`, type: 'esriFieldTypeString' }],
              });
        const row = (isCensus ? parseCensusLine : parseFieldsLine)(line);
        const values = [...rowValues(row as never)];
        const day = String(values[1]);

        const asObject = Object.fromEntries(def.columns.map((c, i) => [c, values[i]]));
        const options = changes(isCensus, s.failure, asObject);
        const change = s.differ ? options[s.pick % options.length] : {};
        const stored = def.columns.map((c, i) => (c in change ? change[c] : values[i]));        const db = fakeDb();
        db.seed(def, stored);
        const before = JSON.stringify([...db.stored(def.name).values()]);

        const r = await runPosix(
          isCensus ? { census: jsonl([line]), fields: '' } : { census: '', fields: jsonl([line]) },
          { db },
        );

        const storedAt = Date.parse(String(stored[def.columns.indexOf('taken_at')]));
        const laterOk =
          stored[def.columns.indexOf('status')] === 'ok' && storedAt > Date.parse(takenAt);
        const reports = r.out.filter((l) => l.startsWith('differs '));
        expect(reports).toEqual(s.differ ? [`differs ${source} ${day}${laterOk ? ' later-ok' : ''}`] : []);
        for (const report of reports) expect(report.split(' ')).toHaveLength(laterOk ? 4 : 3);
        // The extra read is only asked for when a row differs.
        expect(db.queries.filter((q) => q.text.startsWith('SELECT 1 ')).length).toBe(s.differ ? 1 : 0);
        expect(r.out.some((l) => /\bdiffers 1\b/.test(l))).toBe(s.differ);
        expect(r.code).toBe(0);
        for (const q of db.queries) expect(/^(INSERT|SELECT) /.test(q.text)).toBe(true);
        expect(db.queries.some((q) => /UPDATE|DELETE/i.test(q.text))).toBe(false);
        expect(JSON.stringify([...db.stored(def.name).values()])).toBe(before);
      }),
      { numRuns: 200 },
    );
  }, 120_000);
});
