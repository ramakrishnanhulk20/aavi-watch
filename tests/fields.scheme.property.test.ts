// Covers schemeOf, the same-scheme branch and the scheme-change branch of decideField (Properties 3, 4, 5).
// Does not cover the run loop, the file writes or the flag save, which tests/fields.diff.property.test.ts runs.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FINGERPRINT_SCHEME, fieldFingerprint } from '@aavi/sources';
import { commonPart, decideField, diffFields, isEmptyDiff, schemeOf } from '../src/fields.js';
import type { Baseline, CodedValue, Field, FieldLine, StoredField } from '../src/fields.js';
import { fieldsRecord } from './helpers/pushDoubles.js';

const RUNS = { numRuns: 100 };
const NAMES = ['a', 'b', 'c', 'd', 'e'];
const TYPES = ['esriFieldTypeString', 'esriFieldTypeInteger', 'esriFieldTypeDouble'];
const CODES = ['0', '1', '2', '3'];
const LABELS = ['Lead', 'Copper', 'Unknown'];
// A 0.11.2 fingerprint of the default pushDoubles fields line, computed with vendor/aavi-sources-0.11.2.tgz.
const OLD_DEFAULT_HASH = 'f2bc130430a4a755fd094c12ef6a8dec19e0bdbb9ae405cf371bd01979b77d14';
const HEX = fc.stringMatching(/^[0-9a-f]{64}$/);

// Small pools, so that equal names, types, codes and labels turn up often enough to reach both branches.
const genPair: fc.Arbitrary<CodedValue> = fc.record({ code: fc.constantFrom(...CODES), label: fc.constantFrom(...LABELS) });
const genPairs = fc.uniqueArray(genPair, { selector: (c) => c.code, maxLength: 4 });
const genStrings = fc.uniqueArray(fc.constantFrom(...CODES), { minLength: 1, maxLength: 4 });

const genField: fc.Arbitrary<Field> = fc.record(
  { name: fc.constantFrom(...NAMES), type: fc.constantFrom(...TYPES), codes: genPairs },
  { requiredKeys: ['name', 'type'] },
);
const genFields = fc.uniqueArray(genField, { selector: (f) => f.name, maxLength: 5 });

const genStoredField: fc.Arbitrary<StoredField> = fc.record(
  {
    name: fc.constantFrom(...NAMES),
    type: fc.constantFrom(...TYPES),
    codes: fc.array(fc.oneof(fc.constantFrom(...CODES), genPair), { maxLength: 4 }),
  },
  { requiredKeys: ['name', 'type'] },
);

// A list as 0.11 stored it: at least one field holds its coded values as plain strings.
const genV1Fields: fc.Arbitrary<StoredField[]> = fc
  .tuple(
    fc.uniqueArray(
      fc.record(
        { name: fc.constantFrom(...NAMES), type: fc.constantFrom(...TYPES), codes: fc.oneof(genStrings, genPairs) },
        { requiredKeys: ['name', 'type'] },
      ),
      { selector: (f) => f.name, maxLength: 4 },
    ),
    fc.record({ name: fc.constant('z'), type: fc.constantFrom(...TYPES), codes: genStrings }),
  )
  .map(([rest, coded]) => [...rest, coded]);

function line(fields: ReadonlyArray<Field>, hash = fieldFingerprint(fields)): FieldLine {
  return { source: 'detroit', takenAt: '2026-11-20T06:00:00.000Z', fields, hash };
}

// The same names and types with the codes of a stored field as pairs, each under any label.
function relabelled(fields: ReadonlyArray<StoredField>): fc.Arbitrary<Field[]> {
  return fc.tuple(
    ...fields.map((f) =>
      f.codes === undefined
        ? fc.constant<Field>({ name: f.name, type: f.type })
        : fc
            .array(fc.constantFrom(...LABELS), { minLength: f.codes.length, maxLength: f.codes.length })
            .map((labels): Field => ({
              name: f.name,
              type: f.type,
              codes: [...new Set(f.codes!.map((c) => (typeof c === 'string' ? c : c.code)))].map((code, i) => ({
                code,
                label: labels[i]!,
              })),
            })),
    ),
  );
}

// One change that the Common_Part sees: a new type, a dropped field, an added field or a new code.
function changed(fields: Field[]): fc.Arbitrary<Field[]> {
  return fc.nat().chain((n) => {
    const kinds: fc.Arbitrary<Field[]>[] = [fc.constant([...fields, { name: 'y', type: TYPES[0]! }])];
    if (fields.length > 0) {
      const i = n % fields.length;
      const target = fields[i]!;
      kinds.push(fc.constant(fields.filter((_, j) => j !== i)));
      kinds.push(fc.constant(fields.map((f, j) => (j === i ? { ...f, type: `${f.type}-changed` } : f))));
      kinds.push(
        fc.constant(
          fields.map((f, j) =>
            j === i ? { ...f, codes: [...(target.codes ?? []), { code: 'new', label: 'New' }] } : f,
          ),
        ),
      );
    }
    return fc.oneof(...kinds);
  });
}

describe('schemeOf', () => {
  // Feature: crew-fixes-2, Property 3: The scheme is read from the line
  // **Validates: Requirements 2.1, 2.2**
  it('Property 3: schemeOf default', () => {
    fc.assert(
      fc.property(fc.uniqueArray(genStoredField, { selector: (f) => f.name, maxLength: 5 }), (fields) => {
        const anyString = fields.some((f) => (f.codes ?? []).some((c) => typeof c === 'string'));
        expect(schemeOf({ fields })).toBe(anyString ? 'fields-v1' : FINGERPRINT_SCHEME);
      }),
      RUNS,
    );
  });

  // **Validates: Requirements 2.2**
  it('reads the default 0.11.2-era fields line as the current scheme, whose hash 0.12.0 reproduces', () => {
    const record = fieldsRecord() as { fields: Field[] };
    expect(FINGERPRINT_SCHEME).toBe('fields-v2');
    expect(schemeOf(record)).toBe('fields-v2');
    expect(fieldFingerprint(record.fields)).toBe(OLD_DEFAULT_HASH);
    const stored: Baseline = { fields: record.fields, hash: OLD_DEFAULT_HASH };
    expect(decideField(stored, line(record.fields), FINGERPRINT_SCHEME)).toEqual({ kind: 'append' });
  });

  // **Validates: Requirements 2.2**
  it('reads a line with a string code as fields-v1 even when other fields hold pairs', () => {
    const fields: StoredField[] = [
      { name: 'a', type: 'esriFieldTypeString', codes: [{ code: '1', label: 'Lead' }] },
      { name: 'b', type: 'esriFieldTypeString', codes: ['1'] },
    ];
    expect(schemeOf({ fields })).toBe('fields-v1');
  });
});

describe('decideField with the same scheme', () => {
  const genSameScheme = genFields.chain((before) =>
    fc.tuple(
      fc.constant(before),
      fc.oneof(fc.constant(before), genFields),
      fc.oneof(fc.constant<'same'>('same'), fc.constant<'fingerprint'>('fingerprint'), HEX),
    ),
  );

  // Feature: crew-fixes-2, Property 4: Same-scheme decision matches hash equality
  // **Validates: Requirements 2.3**
  it('Property 4: appends when the hashes are equal, otherwise flags the diff unless it is empty', () => {
    fc.assert(
      fc.property(genSameScheme, ([before, after, nextHash]) => {
        const baseline: Baseline = { fields: before, hash: fieldFingerprint(before) };
        const hash = nextHash === 'same' ? baseline.hash : nextHash === 'fingerprint' ? fieldFingerprint(after) : nextHash;
        expect(schemeOf(baseline)).toBe(FINGERPRINT_SCHEME);
        const decision = decideField(baseline, line(after, hash), FINGERPRINT_SCHEME);
        if (hash === baseline.hash) {
          expect(decision).toEqual({ kind: 'append' });
          return;
        }
        const diff = diffFields(before, after);
        expect(decision).toEqual(isEmptyDiff(diff) ? { kind: 'append' } : { kind: 'flag', diff });
      }),
      RUNS,
    );
  });

  // **Validates: Requirements 2.3**
  it('flags a relabelled code under the same scheme, because the label is part of the hash', () => {
    const before: Field[] = [{ name: 'a', type: 'esriFieldTypeString', codes: [{ code: '1', label: 'Lead' }] }];
    const after: Field[] = [{ name: 'a', type: 'esriFieldTypeString', codes: [{ code: '1', label: 'Copper' }] }];
    const decision = decideField({ fields: before, hash: fieldFingerprint(before) }, line(after), FINGERPRINT_SCHEME);
    expect(decision).toEqual({ kind: 'flag', diff: { added: [], removed: [], changedTypes: [], changedCodes: ['a'] } });
  });
});

describe('decideField across a scheme change', () => {
  const genEqual = genV1Fields.chain((before) => fc.tuple(fc.constant(before), relabelled(before)));
  const genAny = genV1Fields.chain((before) =>
    fc.tuple(fc.constant(before), fc.oneof(relabelled(before), relabelled(before).chain(changed), genFields)),
  );

  // Feature: crew-fixes-2, Property 5: Scheme change with equal Common_Part appends with no flag
  // **Validates: Requirements 2.4, 2.5, 2.6**
  it('Property 5: appends exactly when the Common_Part is equal', () => {
    fc.assert(
      fc.property(genAny, HEX, ([before, after], storedHash) => {
        const baseline: Baseline = { fields: before, hash: storedHash };
        expect(schemeOf(baseline)).toBe('fields-v1');
        const [a, b] = commonPart(before, after);
        const equal = JSON.stringify(a) === JSON.stringify(b);
        const decision = decideField(baseline, line(after), FINGERPRINT_SCHEME);
        expect(decision.kind).toBe(equal ? 'append' : 'flag');
        if (decision.kind === 'flag') expect(isEmptyDiff(decision.diff)).toBe(false);
      }),
      RUNS,
    );
  });

  // **Validates: Requirements 2.5**
  it('appends for any relabelling of an old line, whatever hash the old line stored', () => {
    fc.assert(
      fc.property(genEqual, HEX, ([before, after], storedHash) => {
        expect(decideField({ fields: before, hash: storedHash }, line(after), FINGERPRINT_SCHEME)).toEqual({ kind: 'append' });
      }),
      RUNS,
    );
  });

  // **Validates: Requirements 2.4, 2.6**
  it('compares the Common_Part when a current line meets a newer current scheme', () => {
    fc.assert(
      fc.property(genFields, genFields, (before, after) => {
        const baseline: Baseline = { fields: before, hash: fieldFingerprint(before) };
        const [a, b] = commonPart(before, after);
        const equal = JSON.stringify(a) === JSON.stringify(b);
        expect(decideField(baseline, line(after), 'fields-v9').kind).toBe(equal ? 'append' : 'flag');
      }),
      RUNS,
    );
  });

  // **Validates: Requirements 2.4**
  it('keeps no label in the Common_Part', () => {
    const [a] = commonPart([{ name: 'a', type: 't', codes: [{ code: '2', label: 'B' }, '1', { code: '1', label: 'A' }] }], []);
    expect(a).toEqual([{ name: 'a', type: 't', codes: ['1', '2'] }]);
  });
});
