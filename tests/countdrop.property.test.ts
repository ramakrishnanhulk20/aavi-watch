// Covers when a Count_Drop_Flag is raised (Property 10) and how the census job finds the previous ok line.
// Does not cover field flags or the dashboard.
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { SourceSpec } from '@aavi/sources';
import { countDrop, readFlags } from '../src/flags.js';
import { lastOkCensusLine, run, type CensusResult, type Deps } from '../src/run.js';
import { makeFakeFiles, makeDeps, makeOut, outLines, type Event } from './helpers/doubles.js';

const KEY = 'detroit';
const FLAGS = join('app', 'data', 'flags.json');
const AT = '2025-01-02T00:00:00.000Z';
const count = fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER });

// Exact model with big integers: a fall of more than 10 percent from a positive value.
const falls = (prev: number, curr: number): boolean =>
  prev > 0 && (BigInt(prev) - BigInt(curr)) * 10n > BigInt(prev);

describe('Property 10: a count drop is raised exactly when lead or unknown falls by more than 10 percent', () => {
  it('matches the model and holds only the two count pairs', () => {
    fc.assert(
      fc.property(count, count, count, count, (pl, pu, cl, cu) => {
        const got = countDrop({ lead: pl, unknown: pu }, { lead: cl, unknown: cu }, AT);
        if (falls(pl, cl) || falls(pu, cu)) {
          expect(got).toEqual({
            kind: 'count-drop',
            since: AT,
            lead: { previous: pl, current: cl },
            unknown: { previous: pu, current: cu },
          });
        } else {
          expect(got).toBeNull();
        }
      }),
      { numRuns: 300 },
    );
  });

  it('raises nothing without a previous line, with a previous 0, or at exactly 10 percent', () => {
    expect(countDrop(null, { lead: 0, unknown: 0 }, AT)).toBeNull();
    expect(countDrop({ lead: 0, unknown: 0 }, { lead: 0, unknown: 0 }, AT)).toBeNull();
    expect(countDrop({ lead: 100, unknown: 100 }, { lead: 90, unknown: 90 }, AT)).toBeNull();
    expect(countDrop({ lead: 100, unknown: 100 }, { lead: 89, unknown: 100 }, AT)).not.toBeNull();
    expect(countDrop({ lead: 100, unknown: 100 }, { lead: 100, unknown: 89 }, AT)).not.toBeNull();
  });
});

function result(lead: number, unknown: number): CensusResult {
  return {
    source: KEY,
    takenAt: AT,
    version: '1',
    total: lead + unknown,
    counts: { lead, 'galvanized-requiring-replacement': 0, unknown, 'non-lead': 0 },
    rawCounts: {},
  };
}

function setup(prior: string | null, next: CensusResult) {
  const events: Event[] = [];
  const fake = makeFakeFiles({ prior, events });
  const deps: Deps = makeDeps({
    census: () => Promise.resolve(next),
    appFolder: 'app',
    out: makeOut(events),
    files: fake.files,
  });
  return { deps, fake, events };
}

const okLine = (lead: number, unknown: number): string => JSON.stringify(result(lead, unknown)) + '\n';
const failLine = JSON.stringify({ source: KEY, takenAt: AT, failure: 'feed-error' }) + '\n';

describe('lastOkCensusLine', () => {
  it('skips failed lines and lines of other sources', () => {
    const other = JSON.stringify({ ...result(1, 1), source: 'other' }) + '\n';
    const text = okLine(50, 20) + failLine + other;
    expect(lastOkCensusLine(text, KEY)).toEqual({ lead: 50, unknown: 20 });
    expect(lastOkCensusLine(failLine, KEY)).toBeNull();
    expect(lastOkCensusLine(null, KEY)).toBeNull();
  });
});

describe('the census job and count drops', () => {
  it('saves a flag and prints count-drop when a count falls, using the last ok line past a failed one', async () => {
    const { deps, fake, events } = setup(okLine(100, 100) + failLine, result(50, 100));
    expect(await run(deps)).toBe(0);
    const flags = await readFlags(deps.files, FLAGS);
    expect(flags[KEY]).toEqual({
      kind: 'count-drop',
      since: AT,
      lead: { previous: 100, current: 50 },
      unknown: { previous: 100, current: 100 },
    });
    expect(outLines(events)).toContain(`count-drop: ${KEY}`);
    expect(fake.state.content.toString('utf8').split('\n').filter(Boolean)).toHaveLength(3);
  });

  it('raises nothing on the first ok line', async () => {
    const { deps } = setup(failLine, result(1, 1));
    await run(deps);
    expect(await readFlags(deps.files, FLAGS)).toEqual({});
  });

  it('keeps a field-change flag that is already saved', async () => {
    const change = { since: 'T', oldHash: 'a', newHash: 'b', added: [], removed: [], changedTypes: [] };
    const { deps } = setup(okLine(100, 100), result(1, 1));
    await deps.files.write(FLAGS, JSON.stringify({ [KEY]: change }));
    await run(deps);
    expect((await readFlags(deps.files, FLAGS))[KEY]).toEqual(change);
  });

  it('prints write-failed and still exits 0 when the flag cannot be saved', async () => {
    const { deps, events } = setup(okLine(100, 100), result(1, 1));
    const realWrite = deps.files.write.bind(deps.files);
    deps.files.write = async (path, text) => {
      if (path === FLAGS) throw new Error('disk');
      return realWrite(path, text);
    };
    expect(await run(deps)).toBe(0);
    expect(outLines(events)).toContain(`${KEY} error: write-failed`);
  });
});
