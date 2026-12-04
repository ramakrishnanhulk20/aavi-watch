// Covers Property 26: the later-ok label on a differs line appears exactly when laterOkDays of the
// same file lines holds the source and day pair.
// Does not cover how the lines are parsed or how the differing row is found.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { laterOkDays } from '../src/push/lines.js';
import type { CensusLine } from '../src/push/lines.js';
import { differsLine } from '../src/push/report.js';
import { PROCESS_TEST_TIMEOUT } from './helpers/timeout.js';

const source = fc.constantFrom('chi', 'nyc', 'det');
const day = fc.constantFrom('2025-01-01', '2025-01-02', '2025-01-03');
const status = fc.constantFrom<string | null>('ok', 'ok', 'feed-error', 'bad-json', null);
const line: fc.Arbitrary<CensusLine> = fc.record({ source, day, status });

describe('differs later-ok label', () => {
  it('is present exactly when laterOkDays holds the pair', () => {
    fc.assert(
      fc.property(fc.array(line, { maxLength: 12 }), source, day, (lines, s, d) => {
        const held = laterOkDays(lines).has(`${s} ${d}`);
        const out = differsLine(s, d, laterOkDays(lines));
        expect(out).not.toBeNull();
        expect(out!.endsWith(' later-ok')).toBe(held);
        expect(out!.startsWith(`differs ${s} ${d}`)).toBe(true);
      }),
      { numRuns: 200 },
    );
  }, PROCESS_TEST_TIMEOUT);

  it('marks a failure followed by a success and not the reverse order', () => {
    const fail = { source: 'chi', day: '2025-01-01', status: 'feed-error' };
    const ok = { source: 'chi', day: '2025-01-01', status: 'ok' };
    expect(differsLine('chi', '2025-01-01', laterOkDays([fail, ok]))).toBe('differs chi 2025-01-01 later-ok');
    expect(differsLine('chi', '2025-01-01', laterOkDays([ok, fail]))).toBe('differs chi 2025-01-01');
  });
});
