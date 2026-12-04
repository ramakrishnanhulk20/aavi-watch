// Covers how the census job raises a Count_Drop_Flag from the output of countDrops alone (Property 9 through run()),
// with a fake countDrops, and one run with the package's own function.
// Does not cover field flags, the dashboard or the push, and does not test the package's rule itself.
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CountDayInput, CountDrop } from '@aavi/sources';
import { readFlags, toCountDropRecord } from '../src/flags.js';
import { run, type CensusResult, type Deps } from '../src/run.js';
import { KEY, makeDeps, makeFakeFiles, makeOut, outLines, type Event } from './helpers/doubles.js';

const FLAGS = join('app', 'data', 'flags.json');
const RUNS = { numRuns: 100 };
const DAY_MS = 86_400_000;
const FIRST_DAY = Date.UTC(2026, 10, 17);
const dayAt = (offset: number): string => new Date(FIRST_DAY + offset * DAY_MS).toISOString().slice(0, 10);
const NEW_DAY = dayAt(10);

function result(day: string, lead: number, unknown: number, source = KEY, hour = '06'): CensusResult {
  return {
    source,
    takenAt: `${day}T${hour}:00:00.000Z`,
    version: '0.12.0',
    basis: 'city class',
    total: lead + unknown,
    counts: { lead, 'galvanized-requiring-replacement': 0, unknown, 'non-lead': 0 },
    rawCounts: {},
  };
}

const okLine = (r: CensusResult): string => JSON.stringify(r) + '\n';
const failLine = (day: string, source = KEY): string =>
  JSON.stringify({ source, takenAt: `${day}T06:00:00.000Z`, failure: 'feed-error' }) + '\n';

function setup(prior: string | null, next: CensusResult, countDrops?: Deps['countDrops']) {
  const events: Event[] = [];
  const fake = makeFakeFiles({ prior, events });
  const calls: CountDayInput[][] = [];
  const deps: Deps = {
    ...makeDeps({ census: () => Promise.resolve(next), appFolder: 'app', out: makeOut(events), files: fake.files }),
    ...(countDrops === undefined
      ? {}
      : {
          countDrops: (days: readonly CountDayInput[]) => {
            calls.push([...days]);
            return countDrops(days);
          },
        }),
  };
  return { deps, fake, events, calls };
}

const genFall = fc.record({
  count: fc.constantFrom<'lead' | 'unknown'>('lead', 'unknown'),
  before: fc.integer({ min: 1, max: 1_000_000 }),
  after: fc.integer({ min: 0, max: 1_000_000 }),
});
// Entries for the new day and for earlier days, as the fake returns them. The census only acts on the new day.
const genEntry: fc.Arbitrary<CountDrop> = fc.record({
  day: fc.oneof(fc.constant(NEW_DAY), fc.integer({ min: 1, max: 9 }).map(dayAt)),
  baseDay: fc.integer({ min: 0, max: 9 }).map(dayAt),
  fell: fc.uniqueArray(genFall, { selector: (f) => f.count, minLength: 1, maxLength: 2 }),
});

describe('the census job and the countDrops output', () => {
  // Feature: crew-fixes-2, Property 9: Count-drop record names exactly the fallen counts
  // **Validates: Requirements 3.1, 3.3, 3.6**
  it('saves exactly the record toCountDropRecord builds from the new day entries, whatever the counts did', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(genEntry, { maxLength: 4 }),
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.integer({ min: 0, max: 1_000_000 }),
        async (output, lead, unknown) => {
          const { deps, events, calls } = setup(okLine(result(dayAt(9), 500_000, 500_000)), result(NEW_DAY, lead, unknown), () => output);
          expect(await run(deps)).toBe(0);
          expect(calls).toHaveLength(1);
          const expected = toCountDropRecord(KEY, output.filter((e) => e.day === NEW_DAY));
          const flags = await readFlags(deps.files, FLAGS);
          if (expected === null) {
            expect(flags).toEqual({});
            expect(outLines(events)).not.toContain(`count-drop: ${KEY}`);
          } else {
            expect(flags).toEqual({ [KEY]: expected });
            expect(outLines(events)).toContain(`count-drop: ${KEY}`);
          }
        },
      ),
      RUNS,
    );
  });

  // **Validates: Requirements 3.3, 3.6**
  it('raises no flag for an output that does not say which count fell, even when lead fell by half', async () => {
    const silent = [
      { day: NEW_DAY, baseDay: dayAt(9), fell: [] },
      { day: NEW_DAY, baseDay: dayAt(9) },
      { day: NEW_DAY, baseDay: dayAt(9), fell: [{ before: 100, after: 50 }] },
      { day: NEW_DAY, baseDay: dayAt(9), fell: [{ count: 'total', before: 100, after: 50 }] },
      { day: NEW_DAY, fell: [{ count: 'lead', before: 100, after: 50 }] },
    ] as unknown as CountDrop[];
    expect(toCountDropRecord(KEY, silent)).toBeNull();
    const { deps, events } = setup(okLine(result(dayAt(9), 100, 100)), result(NEW_DAY, 50, 100), () => silent);
    expect(await run(deps)).toBe(0);
    expect(await readFlags(deps.files, FLAGS)).toEqual({});
    expect(outLines(events)).not.toContain(`count-drop: ${KEY}`);
  });

  // **Validates: Requirements 3.1**
  it('hands countDrops one row per day for this source, the earliest line of a day and failures included', async () => {
    const other = 'denver';
    const prior =
      okLine(result(dayAt(7), 100, 100)) +
      okLine(result(dayAt(7), 1, 1, KEY, '09')) +
      failLine(dayAt(8)) +
      okLine(result(dayAt(9), 90, 90, other)) +
      okLine(result(dayAt(9), 80, 70));
    const { deps, calls } = setup(prior, result(NEW_DAY, 60, 50), () => []);
    await run(deps);
    expect(calls).toEqual([
      [
        { day: dayAt(7), status: 'ok', version: '0.12.0', counts: { lead: 100, unknown: 100 } },
        { day: dayAt(8), status: 'feed-error', version: '', counts: null },
        { day: dayAt(9), status: 'ok', version: '0.12.0', counts: { lead: 80, unknown: 70 } },
        { day: NEW_DAY, status: 'ok', version: '0.12.0', counts: { lead: 60, unknown: 50 } },
      ],
    ]);
  });

  // **Validates: Requirements 3.1, 3.3, 3.7**
  it('uses the package countDrops when none is passed in, with the base day it reports', async () => {
    const { deps, events } = setup(okLine(result(dayAt(8), 100, 100)) + failLine(dayAt(9)), result(NEW_DAY, 50, 100));
    expect(await run(deps)).toBe(0);
    expect((await readFlags(deps.files, FLAGS))[KEY]).toEqual({
      kind: 'count-drop',
      since: NEW_DAY,
      drops: [{ count: 'lead', before: 100, after: 50, beforeDay: dayAt(8), afterDay: NEW_DAY }],
    });
    expect(outLines(events)).toContain(`count-drop: ${KEY}`);
  });

  it('keeps a field-change flag that is already saved', async () => {
    const change = { since: 'T', oldHash: 'a', newHash: 'b', added: [], removed: [], changedTypes: [] };
    const drop: CountDrop = { day: NEW_DAY, baseDay: dayAt(9), fell: [{ count: 'lead', before: 100, after: 1 }] };
    const { deps } = setup(okLine(result(dayAt(9), 100, 100)), result(NEW_DAY, 1, 1), () => [drop]);
    await deps.files.write(FLAGS, JSON.stringify({ [KEY]: change }));
    await run(deps);
    expect((await readFlags(deps.files, FLAGS))[KEY]).toEqual(change);
  });

  it('prints write-failed and still exits 0 when the flag cannot be saved', async () => {
    const drop: CountDrop = { day: NEW_DAY, baseDay: dayAt(9), fell: [{ count: 'unknown', before: 100, after: 1 }] };
    const { deps, events } = setup(okLine(result(dayAt(9), 100, 100)), result(NEW_DAY, 1, 1), () => [drop]);
    const realWrite = deps.files.write.bind(deps.files);
    deps.files.write = async (path, text) => {
      if (path === FLAGS) throw new Error('disk');
      return realWrite(path, text);
    };
    expect(await run(deps)).toBe(0);
    expect(outLines(events)).toContain(`${KEY} error: write-failed`);
  });
});
