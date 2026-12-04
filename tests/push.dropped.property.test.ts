// Covers Property 50: the push reports the bytes the Staging_Script dropped, within 200 characters,
// and reads an unusable dropped.json as 0 with the word dropped-unreadable.
// Does not cover the Staging_Script, which has its own Python tests.
import { mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import { MAX_DROPPED_BYTES, readDropped } from '../src/push/dropped.js';
import { summaryLine } from '../src/push/report.js';
import { runPosix } from './helpers/pushGen.js';
import { censusLine, jsonl, stampAt } from './helpers/pushDoubles.js';
import { PROCESS_TEST_TIMEOUT } from './helpers/timeout.js';

// **Property 50: The push reports dropped bytes within the line limit**
// **Validates: Requirements 23.6, 23.7**

const isWindows = process.platform === 'win32';
const base = mkdtempSync(join(tmpdir(), 'push-dropped-'));
afterAll(() => rmSync(base, { recursive: true, force: true }));

// Counts come from files of at most 8,388,608 bytes. A dropped count is a file size, so 2^40 is generous.
const rowCount = fc.integer({ min: 0, max: 8_388_608 });
const droppedCount = fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 2 ** 40 }));
const stats = fc.record({
  lines: rowCount,
  refused: fc.dictionary(fc.stringMatching(/^[a-z][a-z0-9-]{0,31}$/), fc.integer({ min: 1, max: 8_388_608 })),
  pending: rowCount,
  inserted: rowCount,
  existing: rowCount,
  differs: rowCount,
  capped: rowCount,
  skippedBytes: rowCount,
  refusedSources: fc.dictionary(fc.stringMatching(/^[a-z][a-z0-9]{0,31}$/), fc.stringMatching(/^[a-z][a-z0-9-]{0,31}$/), {
    maxKeys: 60,
  }),
});

let counter = 0;
const plant = (kind: 'regular' | 'link' | 'folder' | 'big' | 'bad-json' | 'bad-shape', counts = { census: 1, fields: 2 }): string => {
  const dir = join(base, `case-${counter++}`);
  mkdirSync(dir);
  const path = join(dir, 'dropped.json');
  if (kind === 'regular') writeFileSync(path, JSON.stringify(counts));
  if (kind === 'link') {
    writeFileSync(join(dir, 'real'), JSON.stringify(counts));
    symlinkSync(join(dir, 'real'), path);
  }
  if (kind === 'folder') mkdirSync(path);
  if (kind === 'big') writeFileSync(path, JSON.stringify(counts) + ' '.repeat(MAX_DROPPED_BYTES));
  if (kind === 'bad-json') writeFileSync(path, '{"census": 1,');
  if (kind === 'bad-shape') writeFileSync(path, '{"census": -1, "fields": 2}');
  return path;
};

describe('Property 50: the summary line shows dropped bytes', () => {
  it('stays within 200 characters and shows each count above 0', () => {
    fc.assert(
      fc.property(fc.constantFrom('census.jsonl', 'fields.jsonl'), stats, droppedCount, droppedCount, (file, s, census, fields) => {
        const line = summaryLine(file, s, { census, fields });
        expect(line.length).toBeLessThanOrEqual(200);
        expect(line.includes(`skipped census ${census}b`)).toBe(census > 0);
        expect(line.includes(`skipped fields ${fields}b`)).toBe(fields > 0);
        if (census === 0 && fields === 0) expect(line).toBe(summaryLine(file, s));
      }),
      { numRuns: 300 },
    );
  }, PROCESS_TEST_TIMEOUT);

  it('shows skipped census 611576b in the printed summary of a run', async () => {
    const result = await runPosix(
      { census: jsonl([censusLine({ takenAt: stampAt(0) })]), fields: '' },
      { setup: (ctx) => writeFileSync(join(ctx.dataDir, 'dropped.json'), '{"census": 611576, "fields": 0}') },
    );
    const line = result.out.find((l) => l.startsWith('census.jsonl lines')) ?? '';
    expect(line).toContain('skipped census 611576b');
    expect(line).not.toContain('skipped fields');
    expect(result.out).not.toContain('dropped-unreadable');
  });

  it('reads an absent dropped.json as 0 without a flag', async () => {
    const result = await readDropped(join(base, 'nowhere', 'dropped.json'), 0);
    expect(result).toEqual({ counts: { census: 0, fields: 0 }, unreadable: false });
  });

  it.skipIf(isWindows)('reads a good file owned by the given uid', async () => {
    const path = plant('regular', { census: 611576, fields: 7 });
    const result = await readDropped(path, statSync(path).uid);
    expect(result).toEqual({ counts: { census: 611576, fields: 7 }, unreadable: false });
  });

  it.skipIf(isWindows)('reads a link, a folder, a big file or a bad body as 0 and flags it', async () => {
    const me = process.getuid?.() ?? 0;
    for (const kind of ['link', 'folder', 'big', 'bad-json', 'bad-shape'] as const) {
      const result = await readDropped(plant(kind), me);
      expect(result, kind).toEqual({ counts: { census: 0, fields: 0 }, unreadable: true });
    }
  });

  it.skipIf(isWindows)('reads a file owned by someone else as 0 and flags it', async () => {
    const path = plant('regular');
    const result = await readDropped(path, statSync(path).uid + 1);
    expect(result).toEqual({ counts: { census: 0, fields: 0 }, unreadable: true });
  });

  it.skipIf(isWindows)('prints the one word dropped-unreadable in a run and still pushes', async () => {
    const result = await runPosix(
      { census: jsonl([censusLine({ takenAt: stampAt(0) })]), fields: '' },
      { setup: (ctx) => writeFileSync(join(ctx.dataDir, 'dropped.json'), 'not json') },
    );
    expect(result.out).toContain('dropped-unreadable');
    expect(result.code).toBe(0);
    expect(result.out.find((l) => l.startsWith('census.jsonl lines'))).toContain('inserted 1');
  });
});
