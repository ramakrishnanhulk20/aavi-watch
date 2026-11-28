// Covers buildSourcesList and writeSourcesList (Property 11): order, content and round trip.
// Does not cover the run loop or real files.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { makeFakeRegistry } from './helpers/doubles.js';
import type { FakeRegistryEntry } from './helpers/doubles.js';
import type { Files } from '../src/run.js';
import { buildSourcesList, writeSourcesList } from '../src/sourcesList.js';
import type { SourceEntry } from '../src/sourcesList.js';

// Local in-memory file seam: only the calls writeSourcesList makes.
function memoryFiles(): { files: Files; bytes: () => Buffer | null } {
  let content: Buffer | null = null;
  const files = {
    async makeDataFolder() {},
    async size() {
      return content === null ? null : content.length;
    },
    async append(_path: string, text: string) {
      const b = Buffer.from(text, 'utf8');
      content = Buffer.concat([content ?? Buffer.alloc(0), b]);
      return b.length;
    },
    async truncate(_path: string, size: number) {
      content = (content ?? Buffer.alloc(0)).subarray(0, size);
    },
    async remove() {
      content = null;
    },
  } as unknown as Files;
  return { files, bytes: () => content };
}

const text = fc.string({ unit: 'grapheme', maxLength: 30 });

const genEntries: fc.Arbitrary<FakeRegistryEntry[]> = fc.uniqueArray(
  fc.record({
    key: fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/),
    name: text,
    publisherPage: text,
  }),
  { minLength: 1, maxLength: 12, selector: (e) => e.key },
);

async function writeAndRead(entries: SourceEntry[]): Promise<{ raw: Buffer; parsed: { sources: SourceEntry[] } }> {
  const mem = memoryFiles();
  const lines: string[] = [];
  const ok = await writeSourcesList(mem.files, 'data/sources.json', entries, (l) => lines.push(l));
  expect(ok).toBe(true);
  expect(lines).toEqual([]);
  const raw = mem.bytes() as Buffer;
  return { raw, parsed: JSON.parse(raw.toString('utf8')) as { sources: SourceEntry[] } };
}

describe('Property 11: the Sources_List lists the Registry keys in order and round-trips', () => {
  // **Validates: Requirements 2.2, 12.13**
  it('builds one entry per key in order, parses back equal, and rewrites to the same bytes', async () => {
    await fc.assert(
      fc.asyncProperty(genEntries, async (generated) => {
        const registry = makeFakeRegistry(generated);
        const built = buildSourcesList(registry);

        expect(built.map((e) => e.key)).toEqual(generated.map((e) => e.key));
        expect(built).toEqual(
          generated.map((e) => ({ key: e.key, name: e.name, publisherPage: e.publisherPage })),
        );

        const first = await writeAndRead(built);
        expect(first.parsed.sources).toEqual(built);

        const second = await writeAndRead(first.parsed.sources);
        expect(second.raw.equals(first.raw)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });
});
