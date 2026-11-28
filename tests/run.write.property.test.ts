// Covers only the in-memory file seam failing at each step; it does not cover real disk I/O,
// rollback failures, or the census and loader failure paths.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { run } from '../src/run.js';
import {
  FAIL_STEPS,
  genPriorLog,
  genResult,
  makeFakeFiles,
  makeOut,
  outLines,
  makeDeps,
  makeStubCensus,
  KEY,
} from './helpers/doubles.js';
import type { Event } from './helpers/doubles.js';

describe('run write failures', () => {
  it('Feature: crew-app, Property 5: A failed write rolls the log back and prints write-failed', async () => {
    // **Validates: Requirements 3.4, 4.4, 4.6, 7.10**
    await fc.assert(
      fc.asyncProperty(genResult, genPriorLog, fc.constantFrom(...FAIL_STEPS), async (result, prior, fail) => {
        const events: Event[] = [];
        const fake = makeFakeFiles({ prior, fail, events });
        const code = await run(
          makeDeps({
            census: makeStubCensus({ result }).census,
            appFolder: 'app',
            out: makeOut(events),
            files: fake.files,
          }),
        );
        expect(code).toBe(1);
        // A failing data folder also stops the field line write, which reports the same way.
        const line = `${KEY} error: write-failed`;
        expect(outLines(events)).toEqual(fail === 'makeDataFolder' ? [line, line] : [line]);
        expect(fake.state.exists).toBe(prior !== null);
        if (prior !== null) expect(fake.state.content.equals(Buffer.from(prior, 'utf8'))).toBe(true);
        else expect(fake.state.content.length).toBe(0);
      }),
      { numRuns: 100 },
    );
  });
});
