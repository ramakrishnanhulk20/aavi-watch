// Covers run() success path only (Properties 1 and 3) with in-memory doubles.
// Does not cover failures, rollback, formatSummary parsing, the real disk, or the build.
import { join } from 'node:path';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatSummary, run } from '../src/run.js';
import {
  KEY,
  censusEvents,
  genPriorLog,
  genResult,
  makeDeps,
  makeFakeFiles,
  makeOut,
  makeStubCensus,
  oneKeyRegistry,
  outLines,
  type Event,
} from './helpers/doubles.js';

const APP = join('app', 'aavi-watch');
const DATA_DIR = join(APP, 'data');
const LOG_PATH = join(DATA_DIR, 'census.jsonl');

afterEach(() => {
  vi.restoreAllMocks();
});

describe('run success', () => {
  // Feature: crew-app, Property 1: A successful run appends exactly the result as one line
  // **Validates: Requirements 2.2, 2.8, 3.3, 3.5, 3.6, 7.6**
  it('Property 1: appends exactly the result as one line', async () => {
    await fc.assert(
      fc.asyncProperty(genResult, genPriorLog, async (result, prior) => {
        const events: Event[] = [];
        const fake = makeFakeFiles({ prior, events });
        const stub = makeStubCensus({ result });
        const code = await run(
          makeDeps({ census: stub.census, appFolder: APP, out: makeOut(events), files: fake.files }),
        );

        expect(code).toBe(0);
        const expectedLine = JSON.stringify(result) + '\n';
        const content = fake.state.content.toString('utf8');
        expect(fake.state.exists).toBe(true);
        expect(content).toBe((prior ?? '') + expectedLine);

        const appended = content.slice((prior ?? '').length);
        expect(appended.indexOf('\n')).toBe(appended.length - 1);
        expect(appended.split('\n').length).toBe(2);
        // The generator may build null-prototype objects; JSON.parse yields plain ones.
        const plain = {
          ...result,
          counts: { ...result.counts },
          rawCounts: { ...result.rawCounts },
        };
        expect(JSON.parse(appended)).toStrictEqual(plain);

        if (prior === null) expect(content).toBe(expectedLine);

        const names = events.filter((e) => e.type === 'file').map((e) => (e as { call: string }).call);
        expect(names.indexOf('makeDataFolder')).toBeGreaterThanOrEqual(0);
        expect(names.indexOf('makeDataFolder')).toBeLessThan(names.indexOf('append'));
        const append = events.find((e) => e.type === 'file' && e.call === 'append' && e.path === LOG_PATH);
        expect(append).toMatchObject({ path: LOG_PATH, text: expectedLine });
      }),
      { numRuns: 100 },
    );
  });

  // Feature: crew-app, Property 3: A successful run prints exactly one line, after the log write, and exits 0
  // **Validates: Requirements 2.1, 2.3, 2.6**
  it('Property 3: prints one line after the log write and exits 0', async () => {
    const stderrWrite = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await fc.assert(
      fc.asyncProperty(genResult, genPriorLog, async (result, prior) => {
        const events: Event[] = [];
        const fake = makeFakeFiles({ prior, events });
        const stub = makeStubCensus({ result });
        const registry = oneKeyRegistry();
        const code = await run(
          makeDeps({ census: stub.census, registry, appFolder: APP, out: makeOut(events), files: fake.files }),
        );

        expect(code).toBe(0);
        expect(outLines(events)).toStrictEqual([formatSummary(result)]);
        expect(stub.calls).toHaveLength(1);
        expect(stub.calls[0]).toBe(registry.get(KEY));

        // Only census.jsonl is under test: the sources.json and fields.jsonl writes are filtered out.
        const logEvents = censusEvents(events);
        const returned = logEvents.findIndex((e) => e.type === 'file' && e.call === 'append-returned');
        const outAt = logEvents.findIndex((e) => e.type === 'out');
        expect(returned).toBeGreaterThanOrEqual(0);
        expect(returned).toBeLessThan(outAt);
        expect(logEvents.at(-1)?.type).toBe('out');

        expect(stderrWrite).not.toHaveBeenCalled();
        expect(consoleError).not.toHaveBeenCalled();
        expect(consoleWarn).not.toHaveBeenCalled();
      }),
      { numRuns: 100 },
    );
  });
});
