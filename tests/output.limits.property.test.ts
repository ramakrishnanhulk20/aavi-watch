// Covers Property 19: a failure line never carries the thrown error's message, stack or URL.
// Also checks the census summary length and that no output holds private values.
// Does not cover the Gateway's logger, which backend/tests/test_refusal_output_property.py tests.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { errorLine, formatSummary, run, type CensusResult, type Deps } from '../src/run.js';
import { failLine, summaryLine, type FailKind } from '../src/push/report.js';
import { genResult, makeDeps, makeFakeFiles, makeFakeRegistry, makeOut, outLines, type Event } from './helpers/doubles.js';
import { PROCESS_TEST_TIMEOUT } from './helpers/timeout.js';

// **Property 19: A failure line, under any thrown error, never contains the error's own message, stack, or any URL-shaped substring**
// **Validates: Requirements 14.1, 14.3, 14.4**

// Upper case letters only. Every fixed word, key and date printed by the App is lower case or
// digits, so a shared substring of 4 or more characters can only come from leaked message text.
const secretWord = fc.stringMatching(/^[A-Z]{4,12}$/);
const secretText = fc
  .tuple(secretWord, secretWord, secretWord)
  .map(([a, b, c]) => `${a} AT ${b}://USER:${c}@HOST:PORT/DB?SSLMODE=REQUIRE\n    AT ${a} (${b}.JS:1:2)`);

function sharesSubstring(output: string, secret: string, min = 4): boolean {
  for (let i = 0; i + min <= secret.length; i++) {
    if (output.includes(secret.slice(i, i + min))) return true;
  }
  return false;
}

const thrownWith = (secret: string): fc.Arbitrary<unknown> =>
  fc.oneof(
    fc.constantFrom('feed-error', 'bad-json', 'transport-limit', 'bad-count', 'no-version', 'bad-spec', 'NOT-A-KIND').map((kind) => ({
      kind,
      message: secret,
      stack: secret,
      url: secret,
    })),
    fc.constant(new Error(secret)),
    fc.constant(secret),
    fc.constant(Object.assign(new Error(secret), { kind: 'feed-error', cause: secret })),
  );

const FAIL_KINDS: FailKind[] = ['usage', 'no-credential', 'bad-credential', 'db-error', 'unexpected'];

describe('Property 19: failure output holds a fixed kind word only', () => {
  it('errorLine never shows any part of the message', () => {
    fc.assert(
      fc.property(secretText.chain((s) => fc.tuple(fc.constant(s), thrownWith(s))), ([secret, thrown]) => {
        const line = errorLine(thrown);
        expect(line).toMatch(/^error: [a-z-]+$/);
        expect(sharesSubstring(line, secret)).toBe(false);
      }),
      { numRuns: 300 },
    );
  }, PROCESS_TEST_TIMEOUT);

  it('failLine prints a fixed word even when the kind or file is not one', () => {
    fc.assert(
      fc.property(secretText, fc.constantFrom(...FAIL_KINDS), (secret, kind) => {
        for (const line of [
          failLine(secret as unknown as FailKind),
          failLine(secret as unknown as FailKind, secret),
          failLine(kind, secret),
          failLine(kind),
        ]) {
          expect(line).toMatch(/^census-push: fail [a-z-]+( (census|fields)\.jsonl| unknown)?$/);
          expect(sharesSubstring(line, secret)).toBe(false);
        }
      }),
      { numRuns: 200 },
    );
  }, PROCESS_TEST_TIMEOUT);

  it('a whole run prints no message, URL or connection string and keeps every line short', async () => {
    await fc.assert(
      fc.asyncProperty(secretText.chain((s) => fc.tuple(fc.constant(s), thrownWith(s))), async ([secret, thrown]) => {
        const events: Event[] = [];
        const fake = makeFakeFiles({ events });
        const registry = makeFakeRegistry([
          { key: 'detroit', name: 'Detroit', publisherPage: 'https://example.test/detroit' },
          { key: 'flint', name: 'Flint', publisherPage: 'https://example.test/flint' },
        ]);
        const deps: Deps = {
          ...makeDeps({
            census: () => Promise.reject(thrown),
            registry,
            appFolder: '/app',
            out: makeOut(events),
            files: fake.files,
          }),
          queryFieldList: () => Promise.reject(thrown),
        };
        await run(deps);
        const lines = outLines(events);
        expect(lines.length).toBeGreaterThan(0);
        for (const line of lines) {
          expect(line.length).toBeLessThanOrEqual(200);
          expect(sharesSubstring(line, secret)).toBe(false);
          expect(line).not.toMatch(/:\/\/|postgres|\bat \S+ \(/i);
        }
      }),
      { numRuns: 100 },
    );
  });
});

describe('summary lines hold only keys, dates and counts', () => {
  const polluted = (r: CensusResult, value: string): CensusResult =>
    ({ ...r, address: value, lat: value, lng: value, city: value, connection: value }) as unknown as CensusResult;

  it('the census summary line is at most 200 characters and holds no raw value', () => {
    fc.assert(
      fc.property(genResult, secretText, (result, secret) => {
        const line = formatSummary(polluted(result, secret));
        expect(line.length).toBeLessThanOrEqual(200);
        expect(sharesSubstring(line, secret)).toBe(false);
      }),
      { numRuns: 200 },
    );
  }, PROCESS_TEST_TIMEOUT);

  it('the push summary line holds no raw refusal reason or source text', () => {
    fc.assert(
      fc.property(secretText, (secret) => {
        const line = summaryLine('census.jsonl', {
          lines: 3,
          refused: { [secret]: 2 },
          pending: 0,
          inserted: 1,
          existing: 0,
          differs: 0,
          capped: 0,
          skippedBytes: 0,
          refusedSources: { [secret]: secret },
        });
        expect(line.length).toBeLessThanOrEqual(200);
        expect(sharesSubstring(line, secret)).toBe(false);
      }),
      { numRuns: 200 },
    );
  }, PROCESS_TEST_TIMEOUT);

  it('a long census summary stays inside 200 characters at the largest counts', () => {
    const big = Number.MAX_SAFE_INTEGER;
    const line = formatSummary({
      source: 'a'.repeat(32),
      takenAt: '2100-01-01T00:00:00.000Z',
      version: 'v',
      total: big,
      counts: { lead: big, 'galvanized-requiring-replacement': big, unknown: big, 'non-lead': big },
      rawCounts: {},
    });
    expect(line.length).toBeLessThanOrEqual(200);
  });
});
