// Covers when a flag is set and cleared across simulated runs (Property 3), on in-memory files.
// Does not cover the census counts or the field fingerprint itself.
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { SourceSpec } from '@aavi/sources';
import { fingerprint, type Field, type FieldListOutcome } from '../src/fields.js';
import { clearFlag, readFlags, type FlagRecord } from '../src/flags.js';
import { run, type CensusResult, type Deps, type Files } from '../src/run.js';
import { PROCESS_TEST_TIMEOUT } from './helpers/timeout.js';

const KEY = 'detroit';
const APP = '/app';
const FLAGS_PATH = join(APP, 'data', 'flags.json');

// Distinct field lists, so distinct pool indexes always mean distinct fingerprints.
const POOL: ReadonlyArray<ReadonlyArray<Field>> = [
  [{ name: 'a', type: 'string' }],
  [
    { name: 'a', type: 'string' },
    { name: 'b', type: 'integer' },
  ],
  [{ name: 'a', type: 'integer' }],
  [
    { name: 'c', type: 'string' },
    { name: 'a', type: 'string' },
  ],
];

type Step =
  | { op: 'run'; pick: number }
  | { op: 'fail'; how: 'outcome' | 'throw' }
  | { op: 'clear' };

const genStep: fc.Arbitrary<Step> = fc.oneof(
  { weight: 5, arbitrary: fc.integer({ min: 0, max: POOL.length - 1 }).map((pick): Step => ({ op: 'run', pick })) },
  { weight: 2, arbitrary: fc.constantFrom<'outcome' | 'throw'>('outcome', 'throw').map((how): Step => ({ op: 'fail', how })) },
  { weight: 2, arbitrary: fc.constant<Step>({ op: 'clear' }) },
);

function memoryFiles(store: Map<string, string>): Files {
  return {
    async makeDataFolder() {},
    async size(path) {
      const text = store.get(path);
      return text === undefined ? null : Buffer.byteLength(text, 'utf8');
    },
    async append(path, text) {
      store.set(path, (store.get(path) ?? '') + text);
      return Buffer.byteLength(text, 'utf8');
    },
    async truncate(path, size) {
      const bytes = Buffer.from(store.get(path) ?? '', 'utf8');
      store.set(path, bytes.subarray(0, size).toString('utf8'));
    },
    async remove(path) {
      store.delete(path);
    },
    async read(path) {
      return store.get(path) ?? null;
    },
    async write(path, text) {
      store.set(path, text);
    },
  };
}

const CENSUS: CensusResult = {
  source: KEY,
  takenAt: '2025-01-01T00:00:00.000Z',
  version: '1',
  total: 10,
  counts: { lead: 1, 'galvanized-requiring-replacement': 2, unknown: 3, 'non-lead': 4 },
  rawCounts: {},
};

describe('Property 3: a flag is written exactly when the fingerprint changes, and clears only on an explicit action', () => {
  it('matches a model across runs, failed runs and explicit clears', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(genStep, { minLength: 1, maxLength: 25 }), async (steps) => {
        const store = new Map<string, string>();
        const files = memoryFiles(store);
        let script: () => Promise<FieldListOutcome> = () => Promise.reject(new Error('unset'));
        const deps: Deps = {
          registry: new Map([[KEY, { key: KEY, name: 'Detroit', publisherPage: 'https://example.test' } as SourceSpec]]),
          census: () => Promise.resolve(CENSUS),
          queryFieldList: () => script(),
          appFolder: APP,
          out: () => undefined,
          files,
        };

        let lastHash: string | null = null;
        let expected: FlagRecord | null = null;

        for (const step of steps) {
          if (step.op === 'clear') {
            await clearFlag(files, FLAGS_PATH, KEY);
            expected = null;
          } else if (step.op === 'fail') {
            script =
              step.how === 'throw'
                ? () => Promise.reject(new Error('boom'))
                : () => Promise.resolve({ kind: 'failed', reason: 'bad-shape' });
            await run(deps);
          } else {
            const fields = POOL[step.pick] as ReadonlyArray<Field>;
            const hash = fingerprint(fields);
            script = () => Promise.resolve({ kind: 'fields', fields });
            await run(deps);
            if (lastHash !== null && lastHash !== hash) {
              const flag = (await readFlags(files, FLAGS_PATH))[KEY];
              expect(flag).toBeDefined();
              expect((flag as FlagRecord | undefined)?.oldHash).toBe(lastHash);
              expect((flag as FlagRecord | undefined)?.newHash).toBe(hash);
              expected = flag as FlagRecord;
            }
            lastHash = hash;
          }

          const actual = (await readFlags(files, FLAGS_PATH))[KEY] ?? null;
          expect(actual).toEqual(expected);
        }
      }),
      { numRuns: 200 },
    );
  }, PROCESS_TEST_TIMEOUT);

  it('sets no flag on the first successful field line and keeps the baseline across a failed run', async () => {
    const store = new Map<string, string>();
    const files = memoryFiles(store);
    let script: () => Promise<FieldListOutcome> = () => Promise.reject(new Error('boom'));
    const deps: Deps = {
      registry: new Map([[KEY, { key: KEY, name: 'Detroit', publisherPage: 'https://example.test' } as SourceSpec]]),
      census: () => Promise.resolve(CENSUS),
      queryFieldList: () => script(),
      appFolder: APP,
      out: () => undefined,
      files,
    };
    await run(deps);
    script = () => Promise.resolve({ kind: 'fields', fields: POOL[0] as ReadonlyArray<Field> });
    await run(deps);
    expect(await readFlags(files, FLAGS_PATH)).toEqual({});
    script = () => Promise.reject(new Error('boom'));
    await run(deps);
    script = () => Promise.resolve({ kind: 'fields', fields: POOL[0] as ReadonlyArray<Field> });
    await run(deps);
    expect(await readFlags(files, FLAGS_PATH)).toEqual({});
    script = () => Promise.resolve({ kind: 'fields', fields: POOL[1] as ReadonlyArray<Field> });
    await run(deps);
    expect(((await readFlags(files, FLAGS_PATH))[KEY] as FlagRecord | undefined)?.oldHash).toBe(fingerprint(POOL[0] as ReadonlyArray<Field>));
  });
});

describe('count-drop records in the flags file', () => {
  it('reads a 0.5.0 count-drop record as the drops list and keeps a field-change record', async () => {
    const store = new Map<string, string>();
    const files = memoryFiles(store);
    const drop = { kind: 'count-drop', since: '2026-11-21T06:00:00.000Z', lead: { previous: 10, current: 5 }, unknown: { previous: 3, current: 3 } };
    const change = { since: 'T', oldHash: 'a', newHash: 'b', added: [], removed: [], changedTypes: [] };
    store.set(FLAGS_PATH, JSON.stringify({ a: drop, b: change }));
    expect(await readFlags(files, FLAGS_PATH)).toEqual({
      a: {
        kind: 'count-drop',
        since: '2026-11-21T06:00:00.000Z',
        drops: [{ count: 'lead', before: 10, after: 5, beforeDay: '', afterDay: '2026-11-21' }],
      },
      b: change,
    });
  });

  it('still rejects a record that is neither shape', async () => {
    const store = new Map<string, string>([[FLAGS_PATH, JSON.stringify({ a: { kind: 'count-drop', since: 'T' } })]]);
    await expect(readFlags(memoryFiles(store), FLAGS_PATH)).rejects.toThrow('bad-flags');
  });
});
