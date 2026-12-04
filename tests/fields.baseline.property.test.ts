// Covers old baseline lines (any stored hash string) against run(), on in-memory files.
// Does not cover the census counts or real disk I/O.
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { FieldInfo } from '@aavi/sources';
import { run } from '../src/run.js';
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

describe('Property 2: old baselines do not flag unchanged fields', () => {
  // Feature: vendor-0-11-2, Property 2
  // **Validates: Requirements 3.1, 3.2, 3.3**
  it('raises no field-change line and no flag for any stored hash string', async () => {
    await fc.assert(
      fc.asyncProperty(genResult, genFields, fc.string({ maxLength: 80 }), async (result, fields, storedHash) => {
        const fake = makeFakeFiles();
        const line = JSON.stringify({ source: KEY, takenAt: '2024-01-01T00:00:00.000Z', fields, hash: storedHash }) + '\n';
        await fake.files.write(FIELDS_PATH, line);
        const lines: string[] = [];
        const deps = makeDeps({
          census: makeStubCensus({ result }).census,
          appFolder: 'app',
          out: (l) => void lines.push(l),
          files: fake.files,
        });
        deps.queryFieldList = async () => ({ kind: 'fields', fields });
        await run(deps);

        expect(lines.filter((l) => l.startsWith('field-change'))).toEqual([]);
        expect(await fake.files.read(FLAGS_PATH)).toBeNull();
      }),
      { numRuns: 100 },
    );
  });
});
