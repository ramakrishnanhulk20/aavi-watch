// Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 18.13
import { describe, expect, it } from 'vitest';
import {
  censusFailureLine,
  censusLine,
  fakeDb,
  fieldsLine,
  jsonl,
  SOURCE_KEYS,
  stampAt,
} from './helpers/pushDoubles.js';
import { runPosix } from './helpers/pushGen.js';

const source = SOURCE_KEYS[0];
const day = stampAt(0).slice(0, 10);
const takenAt = stampAt(0, 7);

const differsLines = (out: string[]): string[] => out.filter((l) => l.startsWith('differs '));

// The first run stores the row. The second run is the one under test, against the same fake database.
async function twice(first: string, second: string, alter?: (row: Record<string, unknown>) => Record<string, unknown>) {
  const db = fakeDb({ alterStored: alter });
  await runPosix({ census: jsonl([first]), fields: '' }, { db });
  const result = await runPosix({ census: jsonl([second]), fields: '' }, { db });
  return { result, db };
}

describe('read-back', () => {
  it('prints differs for a stored row with one changed field', async () => {
    const line = censusLine({ source, takenAt, counts: [1, 2, 3, 4] });
    const { result } = await twice(line, line, (row) => ({ ...row, lead: Number(row.lead) + 1, unknown: Number(row.unknown) - 1 }));
    expect(differsLines(result.out)).toEqual([`differs ${source} ${day}`]);
    expect(result.code).toBe(0);
  });

  it('prints nothing for a stored row equal to the file row', async () => {
    const line = censusLine({ source, takenAt });
    const { result } = await twice(line, line);
    expect(differsLines(result.out)).toEqual([]);
    expect(result.code).toBe(0);
  });

  it('prints differs for a stored success row against a file failure row', async () => {
    const { result } = await twice(censusLine({ source, takenAt }), censusFailureLine({ source, takenAt }));
    expect(differsLines(result.out)).toEqual([`differs ${source} ${day}`]);
  });

  it('prints nothing for a stored failure row equal to the file row', async () => {
    const line = censusFailureLine({ source, takenAt });
    const { result } = await twice(line, line);
    expect(differsLines(result.out)).toEqual([]);
  });

  it('adds the later-ok marker when the file holds a failure line before a success line for the day', async () => {
    const db = fakeDb();
    await runPosix({ census: jsonl([censusLine({ source, takenAt: stampAt(0, 9), counts: [9, 2, 3, 4] })]), fields: '' }, { db });
    const result = await runPosix(
      {
        census: jsonl([censusFailureLine({ source, takenAt: stampAt(0, 6) }), censusLine({ source, takenAt: stampAt(0, 7) })]),
        fields: '',
      },
      { db },
    );
    expect(differsLines(result.out)).toEqual([`differs ${source} ${day} later-ok`]);
  });

  it('adds no marker when the file holds the success line before the failure line', async () => {
    const db = fakeDb();
    await runPosix({ census: jsonl([censusLine({ source, takenAt: stampAt(0, 9), counts: [9, 2, 3, 4] })]), fields: '' }, { db });
    const result = await runPosix(
      {
        census: jsonl([censusLine({ source, takenAt: stampAt(0, 7) }), censusFailureLine({ source, takenAt: stampAt(0, 8) })]),
        fields: '',
      },
      { db },
    );
    expect(differsLines(result.out)).toEqual([`differs ${source} ${day}`]);
  });

  it('adds no marker from the stored row, whatever it holds', async () => {
    const { result } = await twice(
      censusLine({ source, takenAt: stampAt(0, 9) }),
      censusLine({ source, takenAt: stampAt(0, 7) }),
    );
    expect(differsLines(result.out)).toEqual([`differs ${source} ${day}`]);
  });

  it('never updates a differing stored row and sends one INSERT and one SELECT per table', async () => {
    const db = fakeDb();
    await runPosix({ census: jsonl([censusLine({ source, takenAt, counts: [1, 2, 3, 4] })]) }, { db });
    const stored = structuredClone(db.stored('census_days').get(`${source}|${day}`));
    const firstCount = db.queries.length;
    const result = await runPosix(
      {
        census: jsonl([censusLine({ source, takenAt, counts: [9, 2, 3, 4] })]),
        fields: jsonl([fieldsLine({ source, takenAt })]),
      },
      { db },
    );
    const sent = db.queries.slice(firstCount);
    expect(differsLines(result.out)).toEqual([`differs ${source} ${day}`]);
    expect(db.stored('census_days').get(`${source}|${day}`)).toEqual(stored);
    expect(sent.filter((q) => q.text.startsWith('INSERT'))).toHaveLength(2);
    expect(sent.filter((q) => q.text.startsWith('SELECT'))).toHaveLength(2);
    expect(sent).toHaveLength(4);
    expect(sent.some((q) => /UPDATE|DELETE|BEGIN|COMMIT/i.test(q.text))).toBe(false);
  });

  it('fails with db-error and exit 1 when a key is missing after the insert', async () => {
    const db = fakeDb({ dropAfterInsert: true });
    const result = await runPosix({ census: jsonl([censusLine({ source, takenAt })]) }, { db });
    expect(result.out).toContain('census-push: fail db-error census.jsonl');
    expect(result.code).toBe(1);
  });
});
