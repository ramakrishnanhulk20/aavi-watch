// Covers Property 40: every Census_Job line, and the Census_Push summary with the dropped bytes of task 12.5, fit 200.
// Does not cover counts a run cannot reach: a push reads at most MAX_FILE_BYTES per file, so its line counts have
// at most 7 digits, and its byte figures here stop below 1 PB.
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CountDrop, FieldInfo, SourceSpec } from '@aavi/sources';
import { run, type CensusResult, type Deps } from '../src/run.js';
import { MAX_SUMMARY, summaryLine } from '../src/push/report.js';
import { MAX_FILE_BYTES } from '../src/push/safeFile.js';
import { FAIL_STEPS, makeDeps, makeFakeFiles, makeFakeRegistry, makeFieldListDouble, type FieldScript } from './helpers/doubles.js';
import { SOURCE_KEYS } from './helpers/pushDoubles.js';
import { PROCESS_TEST_TIMEOUT } from './helpers/timeout.js';

const FLAGS_PATH = join('app', 'data', 'flags.json');
const FIELDS_PATH = join('app', 'data', 'fields.jsonl');
const OLD_DAY = '2026-11-20';
const NEW_DAY = '2026-11-21';
// Every registered source, and the longest key the push accepts, so the longest per-source text is printed.
const KEYS = [...SOURCE_KEYS, 'z'.repeat(32)];
const BIG = Number.MAX_SAFE_INTEGER;
const UNDER_1_PB = 999_999_999_999_999;

const genCount = fc.oneof(fc.constant(BIG), fc.integer({ min: 0, max: BIG }));
const genOutcome = fc.record({
  census: fc.oneof(
    fc.record({ lead: genCount, grr: genCount, unknown: genCount, nonLead: genCount }),
    fc.record({ lead: fc.nat(1000), grr: fc.nat(1000), unknown: fc.nat(1000), nonLead: fc.nat(1000) }),
    fc.constantFrom('feed-error', 'bad-json', 'transport-limit', 'bad-count', 'no-version', 'bad-spec', 'not-a-kind').map((kind) => ({ kind })),
  ),
  fields: fc.constantFrom<'same' | 'changed' | 'failed' | 'thrown'>('same', 'changed', 'failed', 'thrown'),
  drop: fc.boolean(),
});

// A total the package can read makes the line count for count drops. Past the safe range the line is still printed.
function result(source: string, c: { lead: number; grr: number; unknown: number; nonLead: number }): CensusResult {
  const sum = c.lead + c.grr + c.unknown + c.nonLead;
  return {
    source,
    takenAt: `${NEW_DAY}T23:59:59.999Z`,
    version: '0.12.0',
    basis: 'combined sides',
    total: Number.isSafeInteger(sum) ? sum : BIG,
    counts: { lead: c.lead, 'galvanized-requiring-replacement': c.grr, unknown: c.unknown, 'non-lead': c.nonLead },
    rawCounts: {},
  };
}

const priorLine = (source: string): string =>
  JSON.stringify({ ...result(source, { lead: 100, grr: 0, unknown: 100, nonLead: 0 }), takenAt: `${OLD_DAY}T06:00:00.000Z`, total: 200 }) + '\n';

describe('Property 40: the Summary_Line never exceeds 200 characters', () => {
  // Feature: crew-fixes-2, Property 40: The Summary_Line never exceeds 200 characters
  // **Validates: Requirements 17.1**
  it('keeps every census job line within 200 characters for any outcome of every source', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(genOutcome, { minLength: KEYS.length, maxLength: KEYS.length }),
        fc.option(fc.constantFrom(...FAIL_STEPS), { nil: undefined }),
        fc.boolean(),
        async (outcomes, fail, flagsFail) => {
          const byKey = new Map(KEYS.map((k, i) => [k, outcomes[i]!]));
          const fake = makeFakeFiles({ prior: KEYS.map(priorLine).join(''), fail });
          const baseline = KEYS.map((k) => JSON.stringify({ source: k, takenAt: `${OLD_DAY}T06:00:00.000Z`, fields: [{ name: 'a', type: 't' }], hash: 'h' }) + '\n');
          await fake.files.write(FIELDS_PATH, baseline.join(''));
          const realWrite = fake.files.write.bind(fake.files);
          fake.files.write = async (path, text) => {
            if (flagsFail && path === FLAGS_PATH) throw new Error('disk');
            return realWrite(path, text);
          };
          const scripts: Record<string, FieldScript> = {};
          for (const [key, o] of byKey) {
            scripts[key] =
              o.fields === 'failed'
                ? { kind: 'failed', reason: 'bad-shape' }
                : o.fields === 'thrown'
                  ? { kind: 'thrown', error: new Error('x'.repeat(400)) }
                  : { kind: 'fields', fields: [{ name: o.fields === 'same' ? 'a' : 'b', type: 't' } as FieldInfo] };
          }
          const lines: string[] = [];
          // countDrops is called right after the census of the same source, so the last census call names it.
          let current = '';
          const deps: Deps = {
            ...makeDeps({
              census: async (spec: SourceSpec) => {
                current = spec.key;
                const c = byKey.get(spec.key)!.census;
                if ('kind' in c) throw Object.assign(new Error('y'.repeat(400)), { kind: c.kind });
                return result(spec.key, c);
              },
              registry: makeFakeRegistry(KEYS.map((key) => ({ key, name: key, publisherPage: 'https://example.test/' }))),
              appFolder: 'app',
              out: (l) => void lines.push(l),
              files: fake.files,
            }),
            queryFieldList: makeFieldListDouble(scripts).queryFieldList,
            countDrops: () =>
              byKey.get(current)!.drop
                ? ([{ day: NEW_DAY, baseDay: OLD_DAY, fell: [{ count: 'lead', before: BIG, after: 0 }] }] as CountDrop[])
                : [],
          };
          await run(deps);
          expect(lines.length).toBeGreaterThan(0);
          for (const line of lines) expect(line.length, line).toBeLessThanOrEqual(MAX_SUMMARY);
        },
      ),
      { numRuns: 100 },
    );
  }, PROCESS_TEST_TIMEOUT);

  const genLineCount = fc.oneof(fc.constant(MAX_FILE_BYTES), fc.integer({ min: 0, max: MAX_FILE_BYTES }));
  const genBytes = fc.oneof(fc.constant(UNDER_1_PB), fc.constant(0), fc.integer({ min: 0, max: UNDER_1_PB }));
  const genStats = fc.record({
    lines: genLineCount,
    refused: fc.dictionary(fc.stringMatching(/^[a-z][a-z0-9-]{0,31}$/), fc.integer({ min: 1, max: MAX_FILE_BYTES })),
    pending: fc.integer({ min: 0, max: 1 }),
    inserted: genLineCount,
    existing: genLineCount,
    differs: genLineCount,
    capped: genLineCount,
    skippedBytes: genBytes,
    refusedSources: fc.option(fc.dictionary(fc.constantFrom(...KEYS), fc.stringMatching(/^[a-z][a-z0-9-]{0,31}$/)), { nil: undefined }),
  });

  // Feature: crew-fixes-2, Property 40: The Summary_Line never exceeds 200 characters
  // **Validates: Requirements 17.1, 23.6**
  it('keeps the push summary within 200 characters with both dropped figures and every refused source', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('census.jsonl', 'fields.jsonl'),
        genStats,
        fc.record({ census: genBytes, fields: genBytes }),
        (file, stats, dropped) => {
          const line = summaryLine(file, stats, dropped);
          expect(line.length, line).toBeLessThanOrEqual(MAX_SUMMARY);
          for (const name of ['census', 'fields'] as const) {
            if (dropped[name] > 0) expect(line).toContain(` skipped ${name} ${dropped[name]}b`);
          }
        },
      ),
      { numRuns: 300 },
    );
  }, PROCESS_TEST_TIMEOUT);

  // **Validates: Requirements 17.1, 23.6**
  it('fits at the largest figures a push can report', () => {
    const line = summaryLine(
      'census.jsonl',
      {
        lines: MAX_FILE_BYTES,
        refused: Object.fromEntries(KEYS.map((k) => [`${k}-refused`, MAX_FILE_BYTES])),
        pending: 1,
        inserted: MAX_FILE_BYTES,
        existing: MAX_FILE_BYTES,
        differs: MAX_FILE_BYTES,
        capped: MAX_FILE_BYTES,
        skippedBytes: UNDER_1_PB,
        refusedSources: Object.fromEntries(KEYS.map((k) => [k, 'extra-key'])),
      },
      { census: UNDER_1_PB, fields: UNDER_1_PB },
    );
    expect(line.length).toBeLessThanOrEqual(MAX_SUMMARY);
    expect(line).toContain(` skipped census ${UNDER_1_PB}b skipped fields ${UNDER_1_PB}b`);
  });
});
