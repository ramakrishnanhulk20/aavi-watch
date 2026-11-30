// Example tests for run() over the vendored registry: end to end census, error lines,
// exit code rules, Sources_List write failure and field list failures.
// Does not cover random inputs (property tests) or live network.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as sources from '@aavi/sources';
import type { SourceSpec } from '@aavi/sources';
import { run } from '../src/run.js';
import type { CensusResult, Deps, Files } from '../src/run.js';
import { SOURCES_WRITE_FAILED_LINE } from '../src/sourcesList.js';
import {
  KINDS,
  makeFakeFiles,
  makeFakeTransport,
  makeFieldListDouble,
  makeOut,
  outLines,
} from './helpers/doubles.js';
import type { Event, FieldScript } from './helpers/doubles.js';

const registry: ReadonlyMap<string, SourceSpec> = sources.specs;
const KEYS = [...registry.keys()];
const FIELDS: FieldScript = { kind: 'fields', fields: [{ name: 'a', type: 'esriFieldTypeString' } as never] };

const allFields = (): Record<string, FieldScript> => Object.fromEntries(KEYS.map((k) => [k, FIELDS]));

const resultFor = (key: string): CensusResult => ({
  source: key,
  takenAt: '2024-01-02T03:04:05.000Z',
  version: 'v1',
  total: 10,
  counts: { lead: 1, 'galvanized-requiring-replacement': 2, unknown: 3, 'non-lead': 4 },
  rawCounts: { Lead: 1 },
});

interface Harness {
  deps: Deps;
  events: Event[];
  fieldCalls: string[];
}

function harness(opts: {
  census?: Deps['census'];
  fields?: Record<string, FieldScript>;
  files?: (base: Files) => Files;
  events?: Event[];
}): Harness {
  const events = opts.events ?? [];
  const ff = makeFakeFiles({ events });
  const fl = makeFieldListDouble(opts.fields ?? allFields());
  const files = opts.files ? opts.files(ff.files) : ff.files;
  const deps: Deps = {
    registry,
    census: opts.census ?? ((spec) => Promise.resolve(resultFor(spec.key))),
    queryFieldList: fl.queryFieldList,
    appFolder: 'app',
    out: makeOut(events),
    files,
  };
  const parse = async (name: string): Promise<{ source?: string; failure?: string }[]> => {
    const text = await files.read(join('app', 'data', name));
    return (text ?? '')
      .split('\n')
      .filter((l) => l !== '')
      .map((l) => JSON.parse(l) as { source?: string; failure?: string });
  };
  const h = { deps, events, fieldCalls: fl.calls } as Harness;
  (h as unknown as { read: typeof parse }).read = parse;
  return h;
}

const readLines = (h: Harness, name: string): Promise<{ source?: string; failure?: string }[]> =>
  (h as unknown as { read: (n: string) => Promise<{ source?: string; failure?: string }[]> }).read(name);

describe('census examples', () => {
  it('the vendored registry starts with the nine original cities in order', () => {
    // Cities added later (norfolk) come after these nine, so only the first nine are pinned.
    expect(KEYS.length).toBeGreaterThanOrEqual(9);
    expect(KEYS.slice(0, 9)).toEqual([
      'detroit',
      'denver',
      'philadelphia',
      'dallas',
      'stlouis',
      'dc',
      'akron',
      'nys',
      'pittsburgh',
    ]);
    expect(KEYS[0]).toBe('detroit');
  });

  it('runs every key end to end through the Fake_Transport and exits 0', async () => {
    const transport = makeFakeTransport([5, 6, 7, 8]);
    // The Fake_Transport answers Detroit's query shape only (the other specs use other fields
    // and dialects), so the real census runs for detroit and the rest get a scripted result.
    const realKeys: string[] = [];
    const h = harness({
      census: async (spec, censusDeps) => {
        if (spec.key === 'detroit') {
          realKeys.push(spec.key);
          return sources.census(spec, { fetch: transport.fetch, ...(censusDeps as object) });
        }
        return resultFor(spec.key);
      },
    });
    const code = await run(h.deps);
    expect(code).toBe(0);
    expect(transport.unexpected).toEqual([]);
    expect(realKeys).toEqual(['detroit']);
    expect(transport.calls()).toBe(1);
    const lines = await readLines(h, 'census.jsonl');
    expect(lines.map((l) => l.source)).toEqual(KEYS);
    expect(lines.every((l) => l.failure === undefined)).toBe(true);
    const sourcesList = JSON.parse((await h.deps.files.read(join('app', 'data', 'sources.json'))) as string) as {
      sources: { key: string }[];
    };
    expect(sourcesList.sources.map((s) => s.key)).toEqual(KEYS);
    expect(h.fieldCalls).toEqual(KEYS);
    expect(outLines(h.events)).toHaveLength(KEYS.length);
  });

  it.each([...KINDS, 'too-many-groups'])('prints the exact line for %s and exits non-zero', async (kind) => {
    const first = KEYS[0] as string;
    const h = harness({
      census: (spec) =>
        spec.key === first ? Promise.reject({ kind, message: 'secret' }) : Promise.resolve(resultFor(spec.key)),
    });
    const code = await run(h.deps);
    expect(code).toBe(1);
    const out = outLines(h.events);
    expect(out[0]).toBe(`${first} error: ${kind}`);
    expect(out).toHaveLength(KEYS.length);
    const lines = await readLines(h, 'census.jsonl');
    expect(lines[0]).toMatchObject({ source: first, failure: kind });
    expect(lines).toHaveLength(KEYS.length);
    expect(out.join('\n')).not.toContain('secret');
  });

  it('prints error: unexpected for an unrecognized failure', async () => {
    const first = KEYS[0] as string;
    const h = harness({
      census: (spec) => (spec.key === first ? Promise.reject(new Error('boom')) : Promise.resolve(resultFor(spec.key))),
    });
    expect(await run(h.deps)).toBe(1);
    expect(outLines(h.events)[0]).toBe(`${first} error: unexpected`);
  });

  it('exits non-zero when any key produces no Census_Line', async () => {
    const last = KEYS[KEYS.length - 1] as string;
    const h = harness({
      files: (base) => ({
        ...base,
        append: (path, text) =>
          path.endsWith('census.jsonl') && text.startsWith(`{"source":"${last}"`)
            ? Promise.reject(new Error('disk'))
            : base.append(path, text),
      }),
    });
    expect(await run(h.deps)).toBe(1);
    expect(outLines(h.events)).toContain(`${last} error: write-failed`);
  });

  it('prints the fixed line when the Sources_List write fails, still runs the census, and exits non-zero', async () => {
    const h = harness({
      files: (base) => ({
        ...base,
        append: (path, text) =>
          path.endsWith('sources.json') ? Promise.reject(new Error('disk: /secret/path')) : base.append(path, text),
      }),
    });
    const code = await run(h.deps);
    expect(code).not.toBe(0);
    const out = outLines(h.events);
    expect(out[0]).toBe(SOURCES_WRITE_FAILED_LINE);
    expect(out.join('\n')).not.toContain('secret');
    const lines = await readLines(h, 'census.jsonl');
    expect(lines.map((l) => l.source)).toEqual(KEYS);
    expect(out).toHaveLength(KEYS.length + 1);
  });

  it.each([
    ['a failed outcome', { kind: 'failed', reason: 'bad-shape' } as FieldScript],
    ['a thrown error', { kind: 'thrown', error: new Error('boom https://x.test') } as FieldScript],
  ])('gives field-list-failed for the key when queryFieldList gives %s, and continues', async (_name, script) => {
    const bad = KEYS[1] as string;
    const h = harness({ fields: { ...allFields(), [bad]: script } });
    const code = await run(h.deps);
    expect(code).toBe(0);
    const census = await readLines(h, 'census.jsonl');
    expect(census.map((l) => l.source)).toEqual(KEYS);
    expect(census.every((l) => l.failure === undefined)).toBe(true);
    const fields = await readLines(h, 'fields.jsonl');
    expect(fields.map((l) => l.source)).toEqual(KEYS);
    const failures = fields.filter((l) => l.failure !== undefined);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ source: bad, failure: 'field-list-failed' });
    expect(h.fieldCalls).toEqual(KEYS);
    expect(await h.deps.files.read(join('app', 'data', 'flags.json'))).toBeNull();
    expect(outLines(h.events).join('\n')).not.toContain('boom');
  });
});
