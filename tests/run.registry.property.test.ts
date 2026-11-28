// Covers the run loop over a whole registry (Property 1): order, isolation of failures, sources.json first.
// Does not cover the real census, real files, or the format of each failure line.
import { join } from 'node:path';
import { Buffer } from 'node:buffer';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { SourceSpec } from '@aavi/sources';
import { run, type CensusResult, type Deps, type Files } from '../src/run.js';
import {
  makeDeps,
  makeFakeDataDir,
  makeFakeRegistry,
  makeFieldListDouble,
  scriptsOf,
  type FakeDataDir,
  type FakeRegistryEntry,
  type FieldScript,
} from './helpers/doubles.js';

// Feature: crew-app-complete, Property 1: The census covers the whole Registry in order, and one failure never stops the rest
// **Validates: Requirements 2.1, 2.2, 2.3, 2.4, 12.2**

const APP = join('/', 'app');
const DATA = join(APP, 'data');
const CENSUS_PATH = join(DATA, 'census.jsonl');
const SOURCES_PATH = join(DATA, 'sources.json');

type Mark = { kind: 'append' | 'write'; path: string };

// Files double over the shared in-memory data folder. It records the order of
// writes to sources.json and census.jsonl.
function filesOver(dir: FakeDataDir, marks: Mark[]): Files {
  return {
    async makeDataFolder() {},
    async size(path) {
      const text = dir.read(path);
      return text === null ? null : Buffer.byteLength(text, 'utf8');
    },
    async append(path, text) {
      marks.push({ kind: 'append', path });
      dir.append(path, text);
      return Buffer.byteLength(text, 'utf8');
    },
    async truncate(path, size) {
      dir.write(path, Buffer.from(dir.read(path) ?? '', 'utf8').subarray(0, size).toString('utf8'));
    },
    async remove(path) {
      dir.files.delete(path);
    },
    async read(path) {
      return dir.read(path);
    },
    async write(path, text) {
      marks.push({ kind: 'write', path });
      dir.write(path, text);
    },
  };
}

type CensusScript = 'ok' | 'fail';

interface Scenario {
  keys: string[];
  census: CensusScript[];
  fields: FieldScript[];
}

const keyArb = fc.stringMatching(/^[a-z][a-z0-9]{0,7}$/);

const fieldScriptArb: fc.Arbitrary<FieldScript> = fc.oneof(
  fc.uniqueArray(fc.stringMatching(/^[a-z]{1,6}$/), { maxLength: 4 }).map((names) => ({
    kind: 'fields' as const,
    fields: names.map((name) => ({ name, type: 'esriFieldTypeString' })),
  })) as fc.Arbitrary<FieldScript>,
  fc.constantFrom('timeout', 'bad-shape').map((reason) => ({ kind: 'failed' as const, reason })) as fc.Arbitrary<FieldScript>,
  fc.constant({ kind: 'thrown', error: new Error('boom https://example.test/x') } as FieldScript),
);

const scenarioArb: fc.Arbitrary<Scenario> = fc
  .uniqueArray(keyArb, { minLength: 1, maxLength: 12 })
  .chain((keys) =>
    fc.record({
      keys: fc.constant(keys),
      census: fc.array(fc.constantFrom<CensusScript>('ok', 'fail'), { minLength: keys.length, maxLength: keys.length }),
      fields: fc.array(fieldScriptArb, { minLength: keys.length, maxLength: keys.length }),
    }),
  );

function resultFor(key: string, index: number): CensusResult {
  return {
    source: key,
    takenAt: `2025-01-${String((index % 28) + 1).padStart(2, '0')}T00:00:00.000Z`,
    version: 'v1',
    total: 10 + index,
    counts: { lead: 1, 'galvanized-requiring-replacement': 2, unknown: 3, 'non-lead': 4 + index },
    rawCounts: { Lead: 1 },
  };
}

interface Outcome {
  code: number;
  census: Array<Record<string, unknown>>;
  sourcesIndex: number;
  firstCensusIndex: number;
  fieldCalls: string[];
}

async function runScenario(s: Scenario, fields: FieldScript[]): Promise<Outcome> {
  const entries: FakeRegistryEntry[] = s.keys.map((key, i) => ({
    key,
    name: `Name ${key}`,
    publisherPage: `https://example.test/${key}`,
    outcome: fields[i],
  }));
  const registry = makeFakeRegistry(entries);
  const dir = makeFakeDataDir();
  const marks: Mark[] = [];
  const list = makeFieldListDouble(scriptsOf(entries));
  const censusCalls: string[] = [];
  const base = makeDeps({
    census: async (spec: SourceSpec) => {
      const i = s.keys.indexOf(spec.key);
      censusCalls.push(spec.key);
      if (s.census[i] === 'fail') throw { kind: 'feed-error' };
      return resultFor(spec.key, i);
    },
    registry,
    appFolder: APP,
    out: () => undefined,
    files: filesOver(dir, marks),
  });
  const deps: Deps = { ...base, queryFieldList: list.queryFieldList };
  const code = await run(deps);
  expect(censusCalls).toEqual(s.keys);
  return {
    code,
    census: dir.jsonl(CENSUS_PATH) as Array<Record<string, unknown>>,
    sourcesIndex: marks.findIndex((m) => m.path === SOURCES_PATH),
    firstCensusIndex: marks.findIndex((m) => m.path === CENSUS_PATH),
    fieldCalls: list.calls,
  };
}

// Failure lines carry the time of the run, so it is blanked before comparing two runs.
function stable(lines: Array<Record<string, unknown>>): unknown[] {
  return lines.map((l) => ('failure' in l ? { ...l, takenAt: 'x' } : l));
}

describe('run: Registry coverage (Property 1)', () => {
  it('writes one line per key in Registry order, whatever fails', async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async (s) => {
        const out = await runScenario(s, s.fields);

        expect(out.census).toHaveLength(s.keys.length);
        out.census.forEach((line, i) => {
          expect(line.source).toBe(s.keys[i]);
          if (s.census[i] === 'ok') {
            expect(line).toEqual(resultFor(s.keys[i] as string, i));
          } else {
            expect(line.failure).toBe('feed-error');
          }
        });
        expect(out.code).toBe(s.census.includes('fail') ? 1 : 0);
        expect(out.fieldCalls).toEqual(s.keys);
      }),
      { numRuns: 100 },
    );
  });

  it('writes sources.json before the first census line', async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async (s) => {
        const out = await runScenario(s, s.fields);
        expect(out.sourcesIndex).toBeGreaterThanOrEqual(0);
        expect(out.firstCensusIndex).toBeGreaterThan(out.sourcesIndex);
      }),
      { numRuns: 100 },
    );
  });

  it('keeps every census line the same when the field list fails or throws', async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async (s) => {
        const good: FieldScript[] = s.keys.map(() => ({ kind: 'fields', fields: [{ name: 'a', type: 'esriFieldTypeString' }] }));
        const withScripts = await runScenario(s, s.fields);
        const baseline = await runScenario(s, good);
        expect(stable(withScripts.census)).toEqual(stable(baseline.census));
        expect(withScripts.code).toBe(baseline.code);
      }),
      { numRuns: 100 },
    );
  });
});
