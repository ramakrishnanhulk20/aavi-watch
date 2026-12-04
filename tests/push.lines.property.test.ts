// Covers Property 2: an unterminated final line is left pending and never parsed.
// Does not cover the file reader or the row parsers.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { splitLines } from "../src/push/lines.js";
import { PROCESS_TEST_TIMEOUT } from './helpers/timeout.js';

// Bytes are compared as latin1 text so the oracle does not share code with the split under test.
const asText = (b: Buffer): string => b.toString("latin1");

// Few distinct byte values make newlines, empty segments and a final newline common.
const byteArb = fc.constantFrom(0x0a, 0x0a, 0x41, 0x7b, 0x00, 0xff, 0xc3);
const bodyArb = fc.array(byteArb, { maxLength: 200 }).map((raw) => Buffer.from(raw));

const withEnding = fc
  .record({ body: bodyArb, endsWithNewline: fc.boolean() })
  .map(({ body, endsWithNewline }) => (endsWithNewline ? Buffer.concat([body, Buffer.from([0x0a])]) : body));

describe("splitLines", () => {
  // Feature: census-push, Property 2: Unterminated tail is left alone
  // **Validates: Requirements 7.1, 7.2**
  it("returns only newline-terminated non-empty segments and flags a tail", () => {
    fc.assert(
      fc.property(withEnding, (bytes) => {
        const parts = asText(bytes).split("\n");
        const tail = parts[parts.length - 1]!;
        const expected = parts.slice(0, -1).filter((p) => p.length > 0);

        const { lines, pending } = splitLines(bytes);

        expect(lines.map(asText)).toEqual(expected);
        expect(pending).toBe(tail.length > 0 ? 1 : 0);
      }),
      { numRuns: 200 },
    );
  }, PROCESS_TEST_TIMEOUT);

  it("never returns the unterminated tail as a line", () => {
    fc.assert(
      fc.property(withEnding, fc.uint8Array({ minLength: 1, maxLength: 20 }), (head, rawTail) => {
        const tail = Buffer.from(rawTail.map((n) => (n === 0x0a ? 0x41 : n)));
        const bytes = Buffer.concat([head, Buffer.from([0x0a]), tail]);

        const { lines, pending } = splitLines(bytes);

        expect(pending).toBe(1);
        expect(lines.map(asText)).toEqual(splitLines(Buffer.concat([head, Buffer.from([0x0a])])).lines.map(asText));
      }),
      { numRuns: 200 },
    );
  }, PROCESS_TEST_TIMEOUT);
});
