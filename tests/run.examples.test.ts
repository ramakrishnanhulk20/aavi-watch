// Example tests for run(): census call, error lines, write failures, real census over Fake_Transport.
// Does not cover property-based behaviour (random inputs), real file system I/O, or live network.
import { describe, expect, it } from 'vitest';
import { run } from '../src/run.js';
import type { CensusResult } from '../src/run.js';
import {
  KEY,
  KINDS,
  makeDeps,
  makeFakeFiles,
  makeFakeTransport,
  makeOut,
  makeStubCensus,
  oneKeyRegistry,
  outLines,
  realCensusLoader,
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

const WRITE_FAILED = `${KEY} error: write-failed`;

describe('run examples', () => {
  it('calls census once with the registry spec', async () => {
    const events: Event[] = [];
    const stub = makeStubCensus({ result: RESULT });
    const ff = makeFakeFiles({ events });
    const registry = oneKeyRegistry();
    const code = await run(
      makeDeps({ census: stub.census, registry, appFolder: 'app', out: makeOut(events), files: ff.files }),
    );
    expect(code).toBe(0);
    expect(stub.calls).toHaveLength(1);
    expect(stub.calls[0]).toBe(registry.get(KEY));
  });

  it.each(KINDS)('prints error: %s, returns 1, appends only the failure line', async (kind) => {
    const events: Event[] = [];
    const stub = makeStubCensus({ failure: { kind, message: 'secret' } });
    const ff = makeFakeFiles({ events });
    const code = await run(
      makeDeps({ census: stub.census, appFolder: 'app', out: makeOut(events), files: ff.files }),
    );
    expect(code).toBe(1);
    expect(outLines(events)).toEqual([`${KEY} error: ${kind}`]);
    // The only calls on census.jsonl are the size check and the append of the failure line.
    expect(ff.fileCalls()).toBe(2);
    const lines = ff.state.content.toString('utf8').split('\n');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0] as string)).toMatchObject({ source: KEY, failure: kind });
    expect(ff.state.content.toString('utf8')).not.toContain('secret');
  });

  it('prints write-failed when the rollback itself throws', async () => {
    const events: Event[] = [];
    const ff = makeFakeFiles({ events, prior: 'old\n', fail: 'append-after-partial-write', failRollback: true });
    const code = await run(
      makeDeps({
        census: makeStubCensus({ result: RESULT }).census,
        appFolder: 'app',
        out: makeOut(events),
        files: ff.files,
      }),
    );
    expect(code).toBe(1);
    expect(outLines(events)).toEqual([WRITE_FAILED]);
  });

  it.each(['makeDataFolder', 'append-before-write'] as const)(
    'gives write-failed and leaves the log unchanged when %s fails',
    async (fail) => {
      const events: Event[] = [];
      const ff = makeFakeFiles({ events, prior: 'old\n', fail });
      const code = await run(
        makeDeps({
          census: makeStubCensus({ result: RESULT }).census,
          appFolder: 'app',
          out: makeOut(events),
          files: ff.files,
        }),
      );
      expect(code).toBe(1);
      // A failing data folder also stops the field line write, which reports the same way.
      expect(outLines(events)).toEqual(fail === 'makeDataFolder' ? [WRITE_FAILED, WRITE_FAILED] : [WRITE_FAILED]);
      expect(ff.state.content.toString('utf8')).toBe('old\n');
      expect(ff.state.exists).toBe(true);
    },
  );

  it('appends a seven-field JSON line from the real census over the Fake_Transport', async () => {
    const events: Event[] = [];
    const transport = makeFakeTransport();
    const ff = makeFakeFiles({ events });
    const real = await realCensusLoader(transport);
    const code = await run(
      makeDeps({
        census: real.census,
        registry: oneKeyRegistry(real.detroitSpec),
        appFolder: 'app',
        out: makeOut(events),
        files: ff.files,
      }),
    );
    expect(code).toBe(0);
    expect(transport.calls()).toBe(1);
    expect(transport.unexpected).toEqual([]);
    const text = ff.state.content.toString('utf8');
    expect(text.endsWith('\n')).toBe(true);
    const parsed = JSON.parse(text.trimEnd()) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(['basis', 'counts', 'rawCounts', 'source', 'takenAt', 'total', 'version']);
    expect(outLines(events)).toHaveLength(1);
  });
});
