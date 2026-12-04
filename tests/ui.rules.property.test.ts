// Covers the banner rules in ui/src/rules.ts only: isStale and isPaused.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isPaused, isStale } from "../ui/src/rules.js";
import { PROCESS_TEST_TIMEOUT } from './helpers/timeout.js';

const HOUR = 3_600_000;
const NOW = new Date("2025-06-15T12:00:00.000Z");
const nowMs = NOW.getTime();

describe("banner rules", () => {
  // Feature: crew-app-complete, Property 5: The staleness and paused banners trigger exactly at their stated conditions
  // **Validates: Requirements 5.4, 5.5, 12.5**
  it("isStale is true only when strictly more than 36 hours old", () => {
    fc.assert(
      fc.property(fc.integer({ min: -72 * HOUR, max: 200 * HOUR }), (ageMs) => {
        const takenAt = new Date(nowMs - ageMs).toISOString();
        return isStale(takenAt, NOW) === ageMs > 36 * HOUR;
      }),
      { numRuns: 200 },
    );
  }, PROCESS_TEST_TIMEOUT);

  it("isStale honours a custom hours threshold", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 100 }),
        fc.integer({ min: -10 * HOUR, max: 300 * HOUR }),
        (hours, ageMs) => {
          const takenAt = new Date(nowMs - ageMs).toISOString();
          return isStale(takenAt, NOW, hours) === ageMs > hours * HOUR;
        },
      ),
      { numRuns: 100 },
    );
  });

  it("isStale is false at exactly 36 hours and true one millisecond later", () => {
    expect(isStale(new Date(nowMs - 36 * HOUR).toISOString(), NOW)).toBe(false);
    expect(isStale(new Date(nowMs - 36 * HOUR - 1).toISOString(), NOW)).toBe(true);
    expect(isStale(new Date(nowMs - 36 * HOUR + 1).toISOString(), NOW)).toBe(false);
  });

  it("isPaused is true only when auto_paused is exactly true", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.boolean(),
          fc.constantFrom<unknown>(undefined, null, 0, 1, "true", "false", {}),
        ),
        (value) => {
          const job = { auto_paused: value } as unknown as { auto_paused: boolean };
          return isPaused(job) === (value === true);
        },
      ),
      { numRuns: 100 },
    );
  });
});
