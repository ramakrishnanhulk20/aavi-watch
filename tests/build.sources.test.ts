// Does not cover: the esbuild bundling step or the committed dist/sources.json (task 21 checks that).
// It checks that the sources writer lists the registry keys in the shape the Gateway reads.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { SourceSpec } from '@aavi/sources';
import { loadRegistry, writeSourcesFile } from '../scripts/write-sources-list.mjs';
import { buildSourcesList } from '../src/sourcesList.js';

const root = join(import.meta.dirname, '..');

function fake(name: string, publisherPage: string): SourceSpec {
  return { name, publisherPage } as unknown as SourceSpec;
}

describe('write-sources-list', () => {
  it('writes { sources: [{ key, name, publisherPage }] } for a fake registry', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sources-list-'));
    try {
      const registry = new Map<string, SourceSpec>([
        ['alpha', fake('Alpha City', 'https://alpha.example/lead')],
        ['beta', fake('Beta City', 'https://beta.example/lead')],
      ]);
      const out = join(dir, 'dist', 'sources.json');
      await writeSourcesFile(out, registry, buildSourcesList);
      const parsed = JSON.parse(await readFile(out, 'utf8'));
      expect(parsed).toEqual({
        sources: [
          { key: 'alpha', name: 'Alpha City', publisherPage: 'https://alpha.example/lead' },
          { key: 'beta', name: 'Beta City', publisherPage: 'https://beta.example/lead' },
        ],
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('holds exactly the registry keys for any registry', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sources-list-'));
    try {
      await fc.assert(
        fc.asyncProperty(
          fc.uniqueArray(fc.stringMatching(/^[a-z]{1,8}$/), { maxLength: 6 }),
          async (keys) => {
            const registry = new Map(keys.map((k) => [k, fake(`N ${k}`, `https://x.example/${k}`)]));
            const out = join(dir, 'sources.json');
            await writeSourcesFile(out, registry, buildSourcesList);
            const parsed = JSON.parse(await readFile(out, 'utf8'));
            expect(parsed.sources.map((s: { key: string }) => s.key)).toEqual(keys);
          },
        ),
        { numRuns: 25 },
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('loads the real registry from the installed package', async () => {
    const { registry, buildList } = await loadRegistry(root);
    const list = buildList(registry);
    expect(list.length).toBeGreaterThan(0);
    expect(list.map((e: { key: string }) => e.key)).toEqual([...registry.keys()]);
  });
});
