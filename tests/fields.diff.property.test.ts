// Covers diffFields (Property 6), the append with no flag for an empty diff through run() (Property 7),
// and the failed flag save of Requirement 2.10, on in-memory files.
// Does not cover real disk I/O, the census counts or count drops.
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { fieldFingerprint } from '@aavi/sources';
import { diffFields } from '../src/fields.js';
import type { CodedValue, Field, StoredField } from '../src/fields.js';
import { run, type Deps } from '../src/run.js';
import { KEY, genResult, makeDeps, makeFakeFiles, makeFieldListDouble, makeStubCensus } from './helpers/doubles.js';

const RUNS = { numRuns: 100 };
const FIELDS_PATH = join('app', 'data', 'fields.jsonl');
const FLAGS_PATH = join('app', 'data', 'flags.json');
const NAMES = ['a', 'b', 'c', 'd', 'e', 'f'];
const TYPES = ['esriFieldTypeString', 'esriFieldTypeInteger'];
const CODES = ['0', '1', '2'];
const LABELS = ['Lead', 'Copper'];

const genPair: fc.Arbitrary<CodedValue> = fc.record({ code: fc.constantFrom(...CODES), label: fc.constantFrom(...LABELS) });
const genCodes = fc.oneof(
  fc.uniqueArray(genPair, { selector: (c) => c.code, maxLength: 3 }),
  fc.uniqueArray(fc.constantFrom(...CODES), { maxLength: 3 }),
);
const genStored = fc.uniqueArray(
  fc.record({ name: fc.constantFrom(...NAMES), type: fc.constantFrom(...TYPES), codes: genCodes }, { requiredKeys: ['name', 'type'] }),
  { selector: (f) => f.name, maxLength: 6 },
);

const codeOf = (c: string | CodedValue): string => (typeof c === 'string' ? c : c.code);

// The rule of Requirement 2.7, written out: sets, with labels only when neither side holds a plain string.
function sameCodesModel(a: StoredField['codes'], b: StoredField['codes']): boolean {
  if (a === undefined || b === undefined) return a === b;
  const strings = [...a, ...b].some((c) => typeof c === 'string');
  const key = (c: string | CodedValue) => (strings || typeof c === 'string' ? codeOf(c) : `${c.code}\u0000${c.label}`);
  const set = (list: ReadonlyArray<string | CodedValue>) => [...new Set(list.map(key))].sort().join('\u0001');
  return set(a) === set(b);
}

describe('diffFields', () => {
  // Feature: crew-fixes-2, Property 6: diffFields partitions correctly
  // **Validates: Requirements 2.7**
  it('Property 6: puts each changed name in exactly the list its change belongs to', () => {
    fc.assert(
      fc.property(genStored, genStored, (before, after) => {
        const diff = diffFields(before, after);
        const old = new Map(before.map((f) => [f.name, f]));
        const now = new Map(after.map((f) => [f.name, f]));
        const sorted = (names: string[]) => [...names].sort();
        expect(sorted(diff.added)).toEqual(sorted(after.filter((f) => !old.has(f.name)).map((f) => f.name)));
        expect(sorted(diff.removed)).toEqual(sorted(before.filter((f) => !now.has(f.name)).map((f) => f.name)));
        expect(sorted(diff.changedTypes)).toEqual(
          sorted(after.filter((f) => old.has(f.name) && old.get(f.name)!.type !== f.type).map((f) => f.name)),
        );
        expect(sorted(diff.changedCodes)).toEqual(
          sorted(
            after
              .filter((f) => old.has(f.name) && old.get(f.name)!.type === f.type && !sameCodesModel(old.get(f.name)!.codes, f.codes))
              .map((f) => f.name),
          ),
        );
        const all = [...diff.added, ...diff.removed, ...diff.changedTypes, ...diff.changedCodes];
        expect(new Set(all).size).toBe(all.length);
      }),
      RUNS,
    );
  });

  // **Validates: Requirements 2.7**
  it('counts a relabel between pairs and ignores labels against plain strings', () => {
    const pair = (label: string): StoredField[] => [{ name: 'a', type: 't', codes: [{ code: '1', label }] }];
    expect(diffFields(pair('Lead'), pair('Copper')).changedCodes).toEqual(['a']);
    expect(diffFields([{ name: 'a', type: 't', codes: ['1'] }], pair('Copper')).changedCodes).toEqual([]);
    expect(diffFields([{ name: 'a', type: 't' }], pair('Copper')).changedCodes).toEqual(['a']);
  });
});

function fieldsLineText(fields: ReadonlyArray<StoredField>, hash: string): string {
  return JSON.stringify({ source: KEY, takenAt: '2026-11-20T06:00:00.000Z', fields, hash }) + '\n';
}

function setup(baselineText: string, next: Field[], result: Parameters<typeof makeStubCensus>[0]) {
  const fake = makeFakeFiles();
  const writes: string[] = [];
  const lines: string[] = [];
  const realWrite = fake.files.write.bind(fake.files);
  fake.files.write = async (path, text) => {
    writes.push(path);
    return realWrite(path, text);
  };
  const deps: Deps = {
    ...makeDeps({ census: makeStubCensus(result).census, appFolder: 'app', out: (l) => void lines.push(l), files: fake.files }),
    queryFieldList: makeFieldListDouble({ [KEY]: { kind: 'fields', fields: next } }).queryFieldList,
  };
  return { fake, deps, writes, lines, realWrite };
}

// A next list with the same set of fields and codes as the baseline, so the diff has four empty lists. Under an
// old baseline the labels are free, because the Common_Part has none.
const genNoChange = genStored.chain((before) => {
  const v1 = before.some((f) => (f.codes ?? []).some((c) => typeof c === 'string'));
  const next = fc.tuple(
    ...before.map((f) =>
      f.codes === undefined
        ? fc.constant<Field>({ name: f.name, type: f.type })
        : fc.constantFrom(...LABELS).map((label): Field => ({
            name: f.name,
            type: f.type,
            codes: f.codes!.map((c) => (typeof c === 'string' ? { code: c, label } : v1 ? { code: c.code, label } : c)),
          })),
    ),
  );
  return fc.tuple(fc.constant(before), next.chain((n) => fc.shuffledSubarray(n, { minLength: n.length })), fc.string());
});

describe('an empty diff through the Census_Job', () => {
  // Feature: crew-fixes-2, Property 7: Empty diff writes no flag
  // **Validates: Requirements 2.8**
  it('Property 7: appends the new baseline and never writes flags.json', async () => {
    await fc.assert(
      fc.asyncProperty(genNoChange, genResult, async ([before, next, storedHash], result) => {
        const v1 = before.some((f) => (f.codes ?? []).some((c) => typeof c === 'string'));
        const baseline = fieldsLineText(before, v1 ? storedHash : fieldFingerprint(before as Field[]));
        const { fake, deps, writes, lines } = setup(baseline, next, { result });
        await fake.files.write(FIELDS_PATH, baseline);
        writes.length = 0;
        await run(deps);
        expect(writes).not.toContain(FLAGS_PATH);
        expect(await fake.files.read(FLAGS_PATH)).toBeNull();
        expect(lines.filter((l) => l.startsWith('field-change'))).toEqual([]);
        const stored = (await fake.files.read(FIELDS_PATH))!.split('\n').filter(Boolean);
        expect(stored).toHaveLength(2);
        expect(stored[0]).toBe(baseline.trimEnd());
        expect(Object.keys(JSON.parse(stored[1]!) as object).sort()).toEqual(['fields', 'hash', 'source', 'takenAt']);
      }),
      RUNS,
    );
  });
});

describe('a failed flag save', () => {
  // **Validates: Requirements 2.10**
  it('leaves fields.jsonl unchanged and exits 1 when flags.json cannot be written', async () => {
    const before: Field[] = [{ name: 'status', type: 'esriFieldTypeString', codes: [{ code: '1', label: 'Lead' }] }];
    const next: Field[] = [{ name: 'status', type: 'esriFieldTypeString', codes: [{ code: '2', label: 'Lead' }] }];
    const baseline = fieldsLineText(before, fieldFingerprint(before));
    const result = {
      source: KEY,
      takenAt: '2026-11-20T06:00:00.000Z',
      version: '0.12.0',
      basis: 'city class',
      total: 2,
      counts: { lead: 1, 'galvanized-requiring-replacement': 0, unknown: 1, 'non-lead': 0 },
      rawCounts: {},
    };
    const { fake, deps, lines, realWrite } = setup(baseline, next, { result });
    await fake.files.write(FIELDS_PATH, baseline);
    fake.files.write = async (path, text) => {
      if (path === FLAGS_PATH) throw new Error('disk');
      return realWrite(path, text);
    };
    expect(await run(deps)).toBe(1);
    expect(await fake.files.read(FIELDS_PATH)).toBe(baseline);
    expect(await fake.files.read(FLAGS_PATH)).toBeNull();
    expect(lines).toContain(`${KEY} error: flag-save-failed`);
    expect(lines.filter((l) => l.startsWith('field-change'))).toEqual([]);
  });
});
