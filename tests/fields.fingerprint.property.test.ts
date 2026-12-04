// Covers fingerprint, diffFields and fieldLine (Property 2), with a fake field list call.
// Does not cover flags, the run loop, or any network call.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { fieldFingerprint } from '@aavi/sources';
import { diffFields, fieldLine, fingerprint } from '../src/fields.js';
import type { Field, FieldDeps } from '../src/fields.js';
import { makeFieldListDouble } from './helpers/doubles.js';
import type { FieldScript } from './helpers/doubles.js';

const RUNS = { numRuns: 100 };

const genField: fc.Arbitrary<Field> = fc.record({
  name: fc.string({ minLength: 1, maxLength: 12 }),
  type: fc.constantFrom('esriFieldTypeString', 'esriFieldTypeInteger', 'esriFieldTypeDouble', 'esriFieldTypeDate'),
});

const genFields = fc.uniqueArray(genField, { selector: (f) => f.name, maxLength: 10 });

const genShuffled = genFields.chain((fields) =>
  fc.tuple(fc.constant(fields), fc.shuffledSubarray(fields, { minLength: fields.length, maxLength: fields.length })),
);

describe('fingerprint (Property 9)', () => {
  const genCoded = fc.uniqueArray(
    fc.record({
      name: fc.string({ minLength: 1, maxLength: 12 }),
      type: fc.constantFrom('esriFieldTypeString', 'esriFieldTypeInteger'),
      codes: fc.option(
        fc.uniqueArray(fc.record({ code: fc.string({ maxLength: 6 }), label: fc.string({ maxLength: 6 }) }), {
          selector: (c) => c.code,
          maxLength: 4,
        }),
        { nil: undefined },
      ),
    }),
    { selector: (f) => f.name, maxLength: 8 },
  );

  // **Validates: Requirements 5.3, 5.5**
  it('equals fieldFingerprint from @aavi/sources for any field list, coded values included', () => {
    fc.assert(
      fc.property(genCoded, (fields) => {
        expect(fingerprint(fields)).toBe(fieldFingerprint(fields));
      }),
      RUNS,
    );
  });

  // **Validates: Requirements 5.3, 5.5**
  it('stores a field line whose hash is the package fingerprint of the stored fields', async () => {
    await fc.assert(
      fc.asyncProperty(genCoded, async (fields) => {
        const line = await fieldLine('k', {}, { queryFieldList: async () => ({ kind: 'fields', fields }) });
        expect('hash' in line && line.hash).toBe(fieldFingerprint(fields));
      }),
      RUNS,
    );
  });

  // **Validates: Requirements 5.5**
  it('changes when only the coded values change', () => {
    const a = [{ name: 'f', type: 'string', codes: [{ code: '1', label: 'One' }, { code: '2', label: 'Two' }] }];
    const b = [{ name: 'f', type: 'string', codes: [{ code: '1', label: 'One' }, { code: '3', label: 'Two' }] }];
    expect(fingerprint(a)).not.toBe(fingerprint(b));
  });
});

describe('fingerprint (Property 2)', () => {
  // **Validates: Requirements 3.1, 3.3**
  it('is equal for the same set of fields in any order', () => {
    fc.assert(
      fc.property(genShuffled, ([a, b]) => {
        expect(fingerprint(b)).toBe(fingerprint(a));
      }),
      RUNS,
    );
  });

  // **Validates: Requirements 3.3, 3.4**
  it('differs when one field is added', () => {
    fc.assert(
      fc.property(genFields, genField, (fields, extra) => {
        fc.pre(!fields.some((f) => f.name === extra.name));
        const after = [...fields, extra];
        expect(fingerprint(after)).not.toBe(fingerprint(fields));
        expect(diffFields(fields, after).added).toEqual([extra.name]);
      }),
      RUNS,
    );
  });

  // **Validates: Requirements 3.3, 3.4**
  it('differs when one field is removed', () => {
    fc.assert(
      fc.property(genFields.filter((f) => f.length > 0), fc.nat(), (fields, n) => {
        const index = n % fields.length;
        const after = fields.filter((_, i) => i !== index);
        expect(fingerprint(after)).not.toBe(fingerprint(fields));
        expect(diffFields(fields, after).removed).toEqual([fields[index]!.name]);
      }),
      RUNS,
    );
  });

  // **Validates: Requirements 3.3, 3.4**
  it('differs when one field is retyped', () => {
    fc.assert(
      fc.property(genFields.filter((f) => f.length > 0), fc.nat(), (fields, n) => {
        const index = n % fields.length;
        const after = fields.map((f, i) => (i === index ? { ...f, type: `${f.type}-changed` } : f));
        expect(fingerprint(after)).not.toBe(fingerprint(fields));
        expect(diffFields(fields, after).changedTypes).toEqual([fields[index]!.name]);
      }),
      RUNS,
    );
  });
});

describe('fieldLine with a fake queryFieldList', () => {
  const spec = { key: 'ignored' };
  const genKeys = fc.uniqueArray(fc.string({ minLength: 1, maxLength: 10 }), { minLength: 1, maxLength: 5 });

  function depsFor(script: FieldScript, key: string) {
    const double = makeFieldListDouble({ [key]: script });
    const deps: FieldDeps = {
      queryFieldList: (_spec, fieldDeps) => double.queryFieldList({ key } as never, fieldDeps),
    };
    return { double, deps };
  }

  // **Validates: Requirements 3.1, 3.3**
  it('gives a Field_Line with the fields and their hash for a fields outcome', async () => {
    await fc.assert(
      fc.asyncProperty(genFields, fc.string({ minLength: 1, maxLength: 10 }), async (fields, key) => {
        const { deps } = depsFor({ kind: 'fields', fields: fields as never }, key);
        const line = await fieldLine(key, spec, deps);
        expect(line).toMatchObject({ source: key, hash: fingerprint(fields) });
        const sorted = [...fields].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        expect('fields' in line && line.fields).toEqual(sorted);
        expect(Number.isNaN(Date.parse((line as { takenAt: string }).takenAt))).toBe(false);
      }),
      RUNS,
    );
  });

  // **Validates: Requirements 12.3, 12.14**
  it('gives field-list-failed for every key on a failed outcome, with no network call', async () => {
    await fc.assert(
      fc.asyncProperty(genKeys, async (keys) => {
        const originalFetch = globalThis.fetch;
        let networkCalls = 0;
        globalThis.fetch = (async () => {
          networkCalls += 1;
          throw new Error('network');
        }) as typeof fetch;
        try {
          for (const key of keys) {
            const { double, deps } = depsFor({ kind: 'failed', reason: 'bad-shape' }, key);
            const line = await fieldLine(key, spec, deps);
            expect(line).toMatchObject({ source: key, failure: 'field-list-failed' });
            expect(Object.keys(line).sort()).toEqual(['failure', 'source', 'takenAt']);
            expect(double.calls).toEqual([key]);
          }
          expect(networkCalls).toBe(0);
        } finally {
          globalThis.fetch = originalFetch;
        }
      }),
      RUNS,
    );
  });

  // **Validates: Requirements 12.3, 12.14**
  it('gives field-list-failed for every key when queryFieldList throws, with no network call', async () => {
    await fc.assert(
      fc.asyncProperty(genKeys, fc.string(), async (keys, message) => {
        const originalFetch = globalThis.fetch;
        let networkCalls = 0;
        globalThis.fetch = (async () => {
          networkCalls += 1;
          throw new Error('network');
        }) as typeof fetch;
        try {
          for (const key of keys) {
            const { deps } = depsFor({ kind: 'thrown', error: new Error(message) }, key);
            const line = await fieldLine(key, spec, deps);
            expect(line).toMatchObject({ source: key, failure: 'field-list-failed' });
            expect(JSON.stringify(line)).not.toContain(message.length > 3 ? message : '\u0000');
          }
          expect(networkCalls).toBe(0);
        } finally {
          globalThis.fetch = originalFetch;
        }
      }),
      RUNS,
    );
  });
});
