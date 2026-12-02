// Covers Properties 12 and 13: one refused source never removes another source's rows,
// and a refused source's printed reason never carries any part of the error message.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SOURCE_KEYS, censusLine, fakeDb, jsonl, stampAt } from './helpers/pushDoubles.js';
import { runPosix } from './helpers/pushGen.js';

const REASON_FOR_STATE: Record<string, string> = {
  '23503': 'unknown-source',
  '23505': 'constraint',
  '08006': 'db-error',
};
const STATES = Object.keys(REASON_FOR_STATE);

// Each source gets one line, and a chosen subset gets a failing SQLSTATE.
const scenario = fc
  .shuffledSubarray([...SOURCE_KEYS], { minLength: 2, maxLength: 6 })
  .chain((sources) =>
    fc.record({
      sources: fc.constant(sources),
      failing: fc.array(fc.constantFrom(...STATES), { minLength: sources.length, maxLength: sources.length }),
      mask: fc.array(fc.boolean(), { minLength: sources.length, maxLength: sources.length }),
    }),
  );

const summaryOf = (out: string[]): string => out.find((l) => l.startsWith('census.jsonl lines ')) ?? '';

describe('push refused sources', () => {
  it('Property 12: one source refusal never removes another source rows', async () => {
    // **Validates: Requirements 7.1, 7.2, 7.3, 7.5, 7.6, 7.7**
    await fc.assert(
      fc.asyncProperty(scenario, async ({ sources, failing, mask }) => {
        const failSources: Record<string, string> = {};
        sources.forEach((s, i) => {
          if (mask[i]) failSources[s] = failing[i];
        });
        const db = fakeDb({ failSources });
        const lines = sources.map((source) => censusLine({ source, takenAt: stampAt(0) }));
        const r = await runPosix({ census: jsonl(lines), fields: '' }, { db });

        const stored = db.stored('census_days');
        const day = stampAt(0).slice(0, 10);
        for (const s of sources) {
          expect(stored.has(`${s}|${day}`)).toBe(!(s in failSources));
        }
        const failed = Object.keys(failSources);
        expect(r.code).toBe(failed.length > 0 ? 1 : 0);

        const summary = summaryOf(r.out);
        if (failed.length === 0) {
          expect(summary).not.toContain('refused-sources');
        } else {
          const pairs = failed
            .map((s) => `${s}=${REASON_FOR_STATE[failSources[s]]}`)
            .sort((a, b) => (a.split('=')[0] < b.split('=')[0] ? -1 : 1))
            .join(',');
          // The summary is capped at 200 characters, so a long list ends with +N for the pairs left out.
          expect(summary.length).toBeLessThanOrEqual(200);
          const listed = summary.split(' refused-sources ')[1] ?? '';
          const all = pairs.split(',');
          const items = listed.split(',');
          const omitted = items[items.length - 1].startsWith('+') ? Number(items.pop()?.slice(1)) : 0;
          expect(items).toEqual(all.slice(0, items.length));
          expect(items.length + omitted).toBe(all.length);
        }
      }),
      { numRuns: 100 },
    );
  }, 120_000);

  it('Property 13: a refused source reason carries no part of the error message', async () => {
    // **Validates: Requirements 7.3, 7.4**
    const marker = fc.stringMatching(/^[A-Za-z0-9]{8,20}$/);
    await fc.assert(
      fc.asyncProperty(marker, fc.constantFrom(...STATES), async (message, state) => {
        const secret = `ZZ${message} postgres://writer:${message}@db.example.test/aavi`;
        const db = fakeDb({ failSources: { [SOURCE_KEYS[0]]: state }, failMessage: secret });
        const lines = SOURCE_KEYS.slice(0, 2).map((source) => censusLine({ source, takenAt: stampAt(0) }));
        const r = await runPosix({ census: jsonl(lines), fields: '' }, { db });
        const printed = [...r.out, ...r.stdout, ...r.stderr].join('\n');
        expect(printed).not.toContain(message);
        expect(printed).not.toContain('postgres://');
        expect(summaryOf(r.out)).toContain(`refused-sources ${SOURCE_KEYS[0]}=${REASON_FOR_STATE[state]}`);
      }),
      { numRuns: 60 },
    );
  }, 120_000);

  it('names a city missing from the sources table and inserts the others', async () => {
    // **Validates: Requirements 7.8**
    const [missing, other] = SOURCE_KEYS;
    const db = fakeDb({ failSources: { [missing]: '23503' } });
    const lines = [missing, other].map((source) => censusLine({ source, takenAt: stampAt(0) }));
    const r = await runPosix({ census: jsonl(lines), fields: '' }, { db });
    expect(r.code).toBe(1);
    expect(summaryOf(r.out)).toContain(`refused-sources ${missing}=unknown-source`);
    expect([...db.stored('census_days').keys()]).toEqual([`${other}|${stampAt(0).slice(0, 10)}`]);
    expect(db.inserts()).toHaveLength(2);
  });
});
