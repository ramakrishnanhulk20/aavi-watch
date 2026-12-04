// Covers the tail-window read of safeFile and the leading-fragment drop of splitLines.
// Does not cover the database steps.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { splitLines } from '../src/push/lines.js';
import { MAX_FILE_BYTES, readInput } from '../src/push/safeFile.js';
import { PROCESS_TEST_TIMEOUT } from './helpers/timeout.js';

const WINDOW = 8_388_608;

async function readBytes(content: Buffer): Promise<Awaited<ReturnType<typeof readInput>>> {
  const dir = await mkdtemp(join(tmpdir(), 'tail-'));
  try {
    const path = join(dir, 'f.jsonl');
    await writeFile(path, content);
    return await readInput(path, statSync(path).uid);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe('tail window read', () => {
  it('uses the 8,388,608 byte window', () => {
    expect(MAX_FILE_BYTES).toBe(WINDOW);
  });

  // Feature: crew-hardening, Property 15: A large file is read from its tail and size alone is never a refusal
  // **Validates: Requirements 8.1, 8.3, 8.5**
  it('returns exactly the last window of a larger file and counts the skipped bytes', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 70_000 }), fc.integer({ min: 0, max: 255 }), async (extra, seed) => {
        const size = WINDOW + extra;
        const content = Buffer.alloc(size);
        for (let i = 0; i < size; i += 1) content[i] = (i * 31 + seed) & 0xff;
        const result = await readBytes(content);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.skippedBytes).toBe(extra);
        expect(result.bytes.length).toBe(WINDOW);
        expect(result.bytes.equals(content.subarray(extra))).toBe(true);
      }),
      { numRuns: 4 },
    );
  });

  it('reads a file at or under the window whole, with 0 skipped', async () => {
    await fc.assert(
      fc.asyncProperty(fc.uint8Array({ maxLength: 4096 }), async (data) => {
        const result = await readBytes(Buffer.from(data));
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.skippedBytes).toBe(0);
          expect(result.bytes.equals(Buffer.from(data))).toBe(true);
        }
      }),
      { numRuns: 25 },
    );
  });
});

describe('splitLines on a tail read', () => {
  // Feature: crew-hardening, Property 16: Dropping the first fragment equals splitting the whole file and discarding earlier lines
  // **Validates: Requirements 8.2**
  it('matches the whole-file split minus lines that start at or before the split offset', () => {
    const lineBody = fc
      .array(fc.constantFrom('a', 'b', 'c', '{', '}', ':', '1'), { minLength: 1, maxLength: 12 })
      .map((chars) => chars.join(''));
    fc.assert(
      fc.property(fc.array(lineBody, { minLength: 1, maxLength: 12 }), fc.boolean(), fc.nat(), (parts, endsWithNewline, cut) => {
        const text = parts.join('\n') + (endsWithNewline ? '\n' : '');
        const whole = Buffer.from(text, 'latin1');
        const offset = 1 + (cut % whole.length);
        const expected: string[] = [];
        let at = 0;
        for (;;) {
          const end = whole.indexOf(0x0a, at);
          if (end === -1) break;
          if (end > at && at > offset) expected.push(whole.subarray(at, end).toString('latin1'));
          at = end + 1;
        }
        const tail = splitLines(whole.subarray(offset), offset);
        expect(tail.lines.map((l) => l.toString('latin1'))).toEqual(expected);
      }),
      { numRuns: 300 },
    );
  }, PROCESS_TEST_TIMEOUT);

  it('keeps default behaviour for a read that starts at byte 0', () => {
    expect(splitLines(Buffer.from('a\nb\n')).lines.map(String)).toEqual(['a', 'b']);
  });

  it('drops the whole fragment when a tail read holds no newline', () => {
    expect(splitLines(Buffer.from('abc'), 5)).toEqual({ lines: [], pending: 1 });
  });
});
