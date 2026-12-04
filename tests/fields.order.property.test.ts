// Covers the order of the flag save and the baseline append in run(), on in-memory files.
// Does not cover the census counts or real disk I/O.
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { fieldFingerprint } from '@aavi/sources';
import type { FieldInfo } from '@aavi/sources';
import { run } from '../src/run.js';
import type { Files } from '../src/run.js';
import { KEY, makeDeps, makeFakeFiles, makeStubCensus, genResult } from './helpers/doubles.js';

const FIELDS_PATH = join('app', 'data', 'fields.jsonl');
const FLAGS_PATH = join('app', 'data', 'flags.json');

const genField: fc.Arbitrary<FieldInfo> = fc.oneof(
  fc.record({ name: fc.string({ minLength: 1, maxLength: 8 }), type: fc.constantFrom('string', 'integer', 'date') }),
  fc.record({
    name: fc.string({ minLength: 1, maxLength: 8 }),
    type: fc.constantFrom('string', 'integer'),
    codes: fc.uniqueArray(fc.record({ code: fc.string({ maxLength: 6 }), label: fc.string({ maxLength: 6 }) }), {
      selector: (c) => c.code,
      maxLength: 4,
    }),
  }),
);
const genFields = fc.uniqueArray(genField, { selector: (f) => f.name, minLength: 1, maxLength: 6 });

const baselineText = (fields: FieldInfo[]): string =>
  JSON.stringify({ source: KEY, takenAt: '2024-01-01T00:00:00.000Z', fields, hash: fieldFingerprint(fields) }) + '\n';

describe('Property 8: a Field_Flag write precedes the baseline append', () => {
  // **Validates: Requirements 5.1, 5.2**
  it('saves the flag first, and a failed flag save leaves fields.jsonl unchanged with exit code 1', async () => {
    await fc.assert(
      fc.asyncProperty(genResult, genFields, genFields, fc.boolean(), async (result, before, after, failFlag) => {
        fc.pre(fieldFingerprint(before) !== fieldFingerprint(after));
        const fake = makeFakeFiles();
        await fake.files.write(FIELDS_PATH, baselineText(before));
        const order: string[] = [];
        const files: Files = {
          ...fake.files,
          async write(path, text) {
            if (path === FLAGS_PATH) {
              order.push('flag');
              if (failFlag) throw new Error('disk: flag');
            }
            return fake.files.write(path, text);
          },
          async append(path, text) {
            if (path === FIELDS_PATH) order.push('baseline');
            return fake.files.append(path, text);
          },
        };
        const deps = makeDeps({ census: makeStubCensus({ result }).census, appFolder: 'app', out: () => undefined, files });
        deps.queryFieldList = async () => ({ kind: 'fields', fields: after });
        const code = await run(deps);

        const fieldsNow = await fake.files.read(FIELDS_PATH);
        if (failFlag) {
          expect(order).toEqual(['flag']);
          expect(fieldsNow).toBe(baselineText(before));
          expect(code).toBe(1);
          expect(await fake.files.read(FLAGS_PATH)).toBeNull();
        } else {
          expect(order).toEqual(['flag', 'baseline']);
          expect(code).toBe(0);
          expect(await fake.files.read(FLAGS_PATH)).toContain(fieldFingerprint(after));
        }
      }),
      { numRuns: 100 },
    );
  });

  it('raises no flag when the fields did not change, and still appends the baseline', async () => {
    const fields: FieldInfo[] = [
      {
        name: 'a',
        type: 'string',
        codes: [
          { code: 'x', label: 'X' },
          { code: 'y', label: 'Y' },
        ],
      },
    ];
    const fake = makeFakeFiles();
    await fake.files.write(FIELDS_PATH, baselineText(fields));
    const sample = fc.sample(genResult, 1)[0]!;
    const deps = makeDeps({ census: makeStubCensus({ result: sample }).census, appFolder: 'app', out: () => undefined, files: fake.files });
    deps.queryFieldList = async () => ({ kind: 'fields', fields });
    expect(await run(deps)).toBe(0);
    expect(await fake.files.read(FLAGS_PATH)).toBeNull();
    expect((await fake.files.read(FIELDS_PATH))!.split('\n').filter(Boolean)).toHaveLength(2);
  });

  it('does not flag a source whose baseline was written with the old hash formula', async () => {
    const fields: FieldInfo[] = [{ name: 'a', type: 'string' }];
    const oldLine = JSON.stringify({ source: KEY, takenAt: '2024-01-01T00:00:00.000Z', fields, hash: 'old-formula-hash' }) + '\n';
    const fake = makeFakeFiles();
    await fake.files.write(FIELDS_PATH, oldLine);
    const deps = makeDeps({
      census: makeStubCensus({ result: fc.sample(genResult, 1)[0]! }).census,
      appFolder: 'app',
      out: () => undefined,
      files: fake.files,
    });
    deps.queryFieldList = async () => ({ kind: 'fields', fields });
    expect(await run(deps)).toBe(0);
    expect(await fake.files.read(FLAGS_PATH)).toBeNull();
  });
});
