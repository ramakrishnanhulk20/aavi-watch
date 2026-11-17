// Example tests for run(): census call, error lines, write failures, real census over Fake_Transport.
// Does not cover property-based behaviour (random inputs), real file system I/O, or live network.
import { describe, expect, it } from 'vitest';
import { run } from '../src/run.js';
import type { CensusResult } from '../src/run.js';
import {
  KINDS,
  STUB_SPEC,
  failingLoader,
  makeFakeFiles,
  makeFakeTransport,
  makeOut,
  makeStubCensus,
  outLines,
  realCensusLoader,
  stubLoader,
} from './helpers/doubles.js';
import type { Event } from './helpers/doubles.js';

const RESULT: CensusResult = {
  source: 'detroit',
  takenAt: '2024-01-02T03:04:05.000Z',
  version: 'v1',
  total: 10,
  counts: { lead: 1, 'galvanized-requiring-replacement': 2, unknown: 3, 'non-lead': 4 },
  rawCounts: { Lead: 1 },
};

describe('run examples', () => {
  it('calls census once with detroitSpec', async () => {
    const events: Event[] = [];
    const stub = makeStubCensus({ result: RESULT });
    const ff = makeFakeFiles({ events });
    const code = await run({ loadSources: stubLoader(stub), appFolder: 'app', out: makeOut(events), files: ff.files });
    expect(code).toBe(0);
    expect(stub.calls).toEqual([STUB_SPEC]);
    expect(stub.calls[0]).toBe(STUB_SPEC);
  });

  it.each(KINDS)('prints error: %s, returns 1, makes no file call', async (kind) => {
    const events: Event[] = [];
    const stub = makeStubCensus({ failure: { kind, message: 'secret' } });
    const ff = makeFakeFiles({ events });
    const code = await run({ loadSources: stubLoader(stub), appFolder: 'app', out: makeOut(events), files: ff.files });
    expect(code).toBe(1);
    expect(outLines(events)).toEqual([`error: ${kind}`]);
    expect(ff.fileCalls()).toBe(0);
  });

  it('prints write-failed when the rollback itself throws', async () => {
    const events: Event[] = [];
    const ff = makeFakeFiles({ events, prior: 'old\n', fail: 'append-after-partial-write', failRollback: true });
    const code = await run({
      loadSources: stubLoader(makeStubCensus({ result: RESULT })),
      appFolder: 'app',
      out: makeOut(events),
      files: ff.files,
    });
    expect(code).toBe(1);
    expect(outLines(events)).toEqual(['error: write-failed']);
  });

  it.each(['makeDataFolder', 'append-before-write'] as const)(
    'gives write-failed and leaves the log unchanged when %s fails',
    async (fail) => {
      const events: Event[] = [];
      const ff = makeFakeFiles({ events, prior: 'old\n', fail });
      const code = await run({
        loadSources: stubLoader(makeStubCensus({ result: RESULT })),
        appFolder: 'app',
        out: makeOut(events),
        files: ff.files,
      });
      expect(code).toBe(1);
      expect(outLines(events)).toEqual(['error: write-failed']);
      expect(ff.state.content.toString('utf8')).toBe('old\n');
      expect(ff.state.exists).toBe(true);
    },
  );

  it('appends a six-field JSON line from the real census over the Fake_Transport', async () => {
    const events: Event[] = [];
    const transport = makeFakeTransport();
    const ff = makeFakeFiles({ events });
    const code = await run({
      loadSources: () => realCensusLoader(transport),
      appFolder: 'app',
      out: makeOut(events),
      files: ff.files,
    });
    expect(code).toBe(0);
    expect(transport.calls()).toBe(1);
    expect(transport.unexpected).toEqual([]);
    const text = ff.state.content.toString('utf8');
    expect(text.endsWith('\n')).toBe(true);
    const parsed = JSON.parse(text.trimEnd()) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(['counts', 'rawCounts', 'source', 'takenAt', 'total', 'version']);
    expect(outLines(events)).toHaveLength(1);
  });
});
