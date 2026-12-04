// Covers Property 17: the summary line has one skipped figure per file and never passes 200 characters.
// Does not cover the wording of the other output lines.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { summaryLine } from '../src/push/report.js';
import { SOURCE_KEYS, censusLine, fakeDb, jsonl, stampAt } from './helpers/pushDoubles.js';
import { runPosix } from './helpers/pushGen.js';
import { PROCESS_TEST_TIMEOUT } from './helpers/timeout.js';

// **Property 17: The summary line carries exactly one skipped-bytes figure per file, and is never longer than 200 characters**
// **Validates: Requirements 8.4, 14.1, 14.2**

const big = fc.oneof(fc.nat(), fc.constant(Number.MAX_SAFE_INTEGER), fc.integer({ min: 0, max: 99 }));
const sourceKey = fc.stringMatching(/^[a-z][a-z0-9]{0,31}$/);
const reasonCode = fc.stringMatching(/^[a-z][a-z0-9-]{0,31}$/);

const stats = fc.record({
  lines: big,
  refused: fc.dictionary(reasonCode, fc.integer({ min: 1, max: Number.MAX_SAFE_INTEGER })),
  pending: big,
  inserted: big,
  existing: big,
  differs: big,
  capped: big,
  skippedBytes: big,
  refusedSources: fc.dictionary(sourceKey, reasonCode, { maxKeys: 60 }),
});

describe('push summary line length', () => {
  it('stays within 200 characters and keeps one skipped figure', () => {
    fc.assert(
      fc.property(fc.constantFrom('census.jsonl', 'fields.jsonl'), stats, (file, s) => {
        const line = summaryLine(file, s);
        expect(line.length).toBeLessThanOrEqual(200);
        expect(line.split(' ').filter((t) => t === 'skipped')).toHaveLength(1);
        expect(line).toMatch(/ skipped \d+( refused-sources |$)/);
      }),
      { numRuns: 300 },
    );
  }, PROCESS_TEST_TIMEOUT);

  it('keeps the exit code of a run where every source is refused', async () => {
    const files = {
      census: jsonl(SOURCE_KEYS.map((source) => censusLine({ source, takenAt: stampAt(0) })), true),
      fields: '',
    };
    const failSources = Object.fromEntries(SOURCE_KEYS.map((k) => [k, '23505']));
    const result = await runPosix(files, { db: fakeDb({ failSources, failMessage: 'x'.repeat(50) }) });
    const summary = result.out.filter((l) => l.startsWith('census.jsonl lines'));
    expect(summary).toHaveLength(1);
    expect(summary[0].length).toBeLessThanOrEqual(200);
    expect(summary[0]).toContain(' refused-sources ');
    expect(result.code).toBe(1);
  });
});
