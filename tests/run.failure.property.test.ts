// Covers a census that rejects or throws (Property 4). The run prints one fixed line and appends
// one failure line to census.jsonl. Other files (sources.json, fields.jsonl) are not under test.
// Does not cover write failures, the success path, or the real census. Runs on an in-memory file double.
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { run } from '../src/run.js';
import {
  KEY,
  KINDS,
  genFailure,
  genPriorLog,
  makeDeps,
  makeStubCensus,
  makeFakeFiles,
  makeOut,
  outLines,
  type Event,
} from './helpers/doubles.js';
import type { Deps } from '../src/run.js';

const SEVEN_LINES = [...KINDS.map((k) => `${KEY} error: ${k}`), `${KEY} error: unexpected`];
const UNEXPECTED = `${KEY} error: unexpected`;

type Route = 'census-reject' | 'census-throw';

function setup(route: Route, thrown: unknown, prior: string | null) {
  const events: Event[] = [];
  const fake = makeFakeFiles({ prior, events });
  const stub = makeStubCensus({ failure: thrown });
  const census: Deps['census'] =
    route === 'census-reject'
      ? stub.census
      : (spec) => {
          stub.calls.push(spec);
          throw thrown;
        };
  const deps = makeDeps({ census, appFolder: '/app', out: makeOut(events), files: fake.files });
  return { events, fake, stub, deps };
}

// The stored kind for a printed line: an unknown kind is stored as bad-spec.
function storedKind(line: string): string {
  return line === UNEXPECTED ? 'bad-spec' : line.slice(`${KEY} error: `.length);
}

describe('Feature: crew-app, Property 4: A census failure prints one fixed error line and appends one failure line', () => {
  /**
   * **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.7, 7.5, 7.9**
   */
  it('prints one of seven exact lines, returns 1, appends only the failure line', async () => {
    await fc.assert(
      fc.asyncProperty(
        genFailure,
        genPriorLog,
        fc.constantFrom<Route>('census-reject', 'census-throw'),
        async (failure, prior, route) => {
          const { events, fake, stub, deps } = setup(route, failure.thrown, prior);

          const code = await run(deps);

          const lines = outLines(events);
          expect(lines).toHaveLength(1);
          expect(SEVEN_LINES).toContain(lines[0]);
          expect(lines[0]).toBe(`${KEY} ${failure.expectedLine}`);
          expect(code).toBe(1);
          expect(stub.calls).toHaveLength(1);

          // Size check, then one append. Nothing is truncated or removed.
          expect(fake.fileCalls()).toBe(2);
          const before = prior ?? '';
          const content = fake.state.content.toString('utf8');
          expect(fake.state.exists).toBe(true);
          expect(content.startsWith(before)).toBe(true);
          const appended = content.slice(before.length);
          expect(appended.indexOf('\n')).toBe(appended.length - 1);
          const stored = JSON.parse(appended) as Record<string, unknown>;
          expect(stored.source).toBe(KEY);
          expect(stored.failure).toBe(storedKind(lines[0] as string));
          expect(typeof stored.takenAt).toBe('string');
          expect(Object.keys(stored).sort()).toEqual(['failure', 'source', 'takenAt']);

          // An unrecognised kind string can be a substring of "error: unexpected"
          // (for example "e"), where absence cannot hold, so only assert absence otherwise.
          for (const m of failure.markers) {
            if (m.length === 0) continue;
            if (UNEXPECTED.includes(m) || SEVEN_LINES.some((l) => l.includes(m))) continue;
            for (const l of lines) expect(l.includes(m)).toBe(false);
            if (m.startsWith('MARKER<')) expect(appended.includes(m)).toBe(false);
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  /**
   * **Validates: Requirement 7.9**
   */
  it('an unrecognised kind string prints exactly "error: unexpected" and is not echoed', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string().filter((s) => !(KINDS as readonly string[]).includes(s) && s !== 'too-many-groups'),
        genPriorLog,
        fc.constantFrom<Route>('census-reject', 'census-throw'),
        async (kind, prior, route) => {
          const { events, fake, deps } = setup(route, { kind }, prior);

          const code = await run(deps);

          const lines = outLines(events);
          expect(lines).toEqual([UNEXPECTED]);
          expect(code).toBe(1);
          expect(fake.fileCalls()).toBe(2);
          const appended = fake.state.content.toString('utf8').slice((prior ?? '').length);
          expect(JSON.parse(appended)).toMatchObject({ source: KEY, failure: 'bad-spec' });
          // Absence is only asserted when the string is not a substring of the
          // fixed line, since "", "e" or "error" are legitimately inside it.
          if (!UNEXPECTED.includes(kind)) {
            for (const l of lines) expect(l.includes(kind)).toBe(false);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
