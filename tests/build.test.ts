// Does not cover running dist/census.mjs or the git status of dist (checked at delivery).
// Does not cover bundle size or runtime behaviour, only bytes, imports and build options.
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, type BuildOptions } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { buildOptions, pushBuildOptions } from '../build-options.mjs';
import { loadRegistry, writeSourcesFile } from '../scripts/write-sources-list.mjs';
import { PROCESS_TEST_TIMEOUT } from './helpers/timeout.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

function specifiers(code: string): string[] {
  const found: string[] = [];
  const patterns = [
    /\bimport\s*(?:[^'"()]*?\bfrom\s*)?(['"])([^'"]+)\1/g,
    /\bexport\s*[^'"();]*?\bfrom\s*(['"])([^'"]+)\1/g,
    /\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/g,
    /\brequire\s*\(\s*(['"])([^'"]+)\1\s*\)/g,
  ];
  for (const re of patterns) {
    for (const m of code.matchAll(re)) found.push(m[2] as string);
  }
  return found;
}

describe('build options', () => {
  it('has the Requirement 5.2 values', () => {
    expect(buildOptions.format).toBe('esm');
    expect(buildOptions.platform).toBe('node');
    expect(buildOptions.target).toBe('node22');
    expect(buildOptions.bundle).toBe(true);
    expect(buildOptions.splitting).toBe(false);
    expect(buildOptions.sourcemap).toBe(false);
    expect(buildOptions.entryPoints).toEqual(['src/census.ts']);
  });
}, PROCESS_TEST_TIMEOUT);

describe('stale-build test', () => {
  it(
    'rebuilds to the committed dist/census.mjs bytes with only node: imports',
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'census-stale-'));
      try {
        const outfile = join(dir, 'census.mjs');
        await build({ ...(buildOptions as BuildOptions), outfile, write: true });
        expect(await readdir(dir)).toEqual(['census.mjs']);
        const output = await readFile(outfile);
        const found = specifiers(output.toString('utf8'));
        expect(found.length).toBeGreaterThan(0);
        for (const spec of found) expect(spec.startsWith('node:')).toBe(true);
        const committed = await readFile(join(root, 'dist', 'census.mjs'));
        expect(output.equals(committed)).toBe(true);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    PROCESS_TEST_TIMEOUT,
  );
}, PROCESS_TEST_TIMEOUT);

describe('stale-build test for the push and the sources list', () => {
  it(
    'rebuilds to the committed dist/census-push.mjs and dist/sources.json bytes',
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'census-push-stale-'));
      try {
        const outfile = join(dir, 'census-push.mjs');
        await build({ ...(pushBuildOptions as BuildOptions), outfile, write: true });
        const committed = await readFile(join(root, 'dist', 'census-push.mjs'));
        expect((await readFile(outfile)).equals(committed)).toBe(true);

        const { registry, buildList } = await loadRegistry(root);
        const listPath = join(dir, 'sources.json');
        await writeSourcesFile(listPath, registry, buildList);
        const committedList = await readFile(join(root, 'dist', 'sources.json'));
        expect((await readFile(listPath)).equals(committedList)).toBe(true);
        const parsed = JSON.parse(committedList.toString('utf8')) as { sources: { key: string }[] };
        expect(parsed.sources.length).toBeGreaterThan(0);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    PROCESS_TEST_TIMEOUT,
  );

  it('keeps dist/census.mjs free of imports other than node: built-ins', async () => {
    const code = (await readFile(join(root, 'dist', 'census.mjs'))).toString('utf8');
    const found = specifiers(code);
    expect(found.length).toBeGreaterThan(0);
    for (const spec of found) expect(spec.startsWith('node:')).toBe(true);
  });
}, PROCESS_TEST_TIMEOUT);

describe('build failure', () => {
  it(
    'exits non-zero, names the cause and leaves an existing output unchanged',
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'census-fail-'));
      try {
        await cp(join(root, 'scripts'), join(dir, 'scripts'), { recursive: true });
        await cp(join(root, 'build-options.mjs'), join(dir, 'build-options.mjs'));
        await cp(join(root, 'package.json'), join(dir, 'package.json'));
        await cp(join(root, 'package-lock.json'), join(dir, 'package-lock.json'));
        await mkdir(join(dir, 'vendor'));
        await cp(join(root, 'vendor', 'aavi-sources-0.12.0.tgz'), join(dir, 'vendor', 'aavi-sources-0.12.0.tgz'));
        await symlink(join(root, 'node_modules'), join(dir, 'node_modules'), 'junction');
        await mkdir(join(dir, 'dist'));
        const known = Buffer.from('// known bytes\nexport {};\n');
        const target = join(dir, 'dist', 'census.mjs');
        await writeFile(target, known);

        const result = await new Promise<{ code: number | null; stderr: string; stdout: string }>(
          (resolve) => {
            execFile(
              process.execPath,
              [join(dir, 'scripts', 'build.mjs')],
              { cwd: dir },
              (error, stdout, stderr) => {
                const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
                resolve({ code, stdout, stderr });
              },
            );
          },
        );

        expect(result.code).not.toBe(0);
        expect(result.stderr).toMatch(/census\.ts/);
        expect(result.stderr).toMatch(/could not resolve/i);
        expect((await readFile(target)).equals(known)).toBe(true);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    PROCESS_TEST_TIMEOUT,
  );
}, PROCESS_TEST_TIMEOUT);
