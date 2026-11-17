// Covers failures before the write only (loadSources throw or reject, census reject).
// Does not cover write failures (Property 5), the success path, or the real census and loader.
// Does not run against real files: the file seam is an in-memory double.
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { run } from '../src/run.js';
import {
  KINDS,
  genFailure,
  genPriorLog,
  failingLoader,
  makeStubCensus,
  stubLoader,
  makeFakeFiles,
  makeOut,
  outLines,
  type Event,
} from './helpers/doubles.js';

const SEVEN_LINES = [...KINDS.map((k) => `error: ${k}`), 'error: unexpected'];
const UNEXPECTED = 'error: unexpected';

type Route = 'load-throw' | 'load-reject' | 'census-reject';

function setup(route: Route, thrown: unknown, prior: string | null) {
  const events: Event[] = [];
  const fake = makeFakeFiles({ prior, events });
  const stub = makeStubCensus({ failure: thrown });
  const loadSources =
    route === 'census-reject'
      ? stubLoader(stub)
      : failingLoader(thrown, route === 'load-throw' ? 'throw' : 'reject');
  const deps = { loadSources, appFolder: '/app', out: makeOut(events), files: fake.files };
  return { events, fake, stub, deps };
}

describe('Feature: crew-app, Property 4: Any failure before the write prints one fixed error line and touches no file', () => {
  /**
   * **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.7, 7.5, 7.9**
   */
  it('prints one of seven exact lines, returns 1, makes no file call', async () => {
    await fc.assert(
      fc.asyncProperty(
        genFailure,
        genPriorLog,
        fc.constantFrom<Route>('load-throw', 'load-reject', 'census-reject'),
        async (failure, prior, route) => {
          const { events, fake, stub, deps } = setup(route, failure.thrown, prior);
          const before = Buffer.from(fake.state.content);
          const existed = fake.state.exists;

          const code = await run(deps);

          const lines = outLines(events);
          expect(lines).toHaveLength(1);
          expect(SEVEN_LINES).toContain(lines[0]);
          expect(lines[0]).toBe(failure.expectedLine);
          expect(code).toBe(1);
          expect(fake.fileCalls()).toBe(0);
          expect(fake.state.exists).toBe(existed);
          expect(fake.state.content.equals(before)).toBe(true);
          if (route !== 'census-reject') expect(stub.calls).toHaveLength(0);
          else expect(stub.calls).toHaveLength(1);

          // An unrecognised kind string can be a substring of "error: unexpected"
          // (for example "e"), where absence cannot hold, so only assert absence otherwise.
          for (const m of failure.markers) {
            if (m.length === 0) continue;
            if (UNEXPECTED.includes(m) || SEVEN_LINES.some((l) => l.includes(m))) continue;
            for (const l of lines) expect(l.includes(m)).toBe(false);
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
        fc.string().filter((s) => !(KINDS as readonly string[]).includes(s)),
        genPriorLog,
        fc.constantFrom<Route>('load-throw', 'load-reject', 'census-reject'),
        async (kind, prior, route) => {
          const { events, fake, deps } = setup(route, { kind }, prior);

          const code = await run(deps);

          const lines = outLines(events);
          expect(lines).toEqual([UNEXPECTED]);
          expect(code).toBe(1);
          expect(fake.fileCalls()).toBe(0);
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
