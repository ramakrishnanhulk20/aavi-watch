// Does not cover running dist/census-push.mjs or connecting to a database.
// Only the build options, the import specifiers and the committed bytes are checked.
import { readFile } from 'node:fs/promises';
import { builtinModules } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, type BuildOptions } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { pushBuildOptions } from '../build-options.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const TIMEOUT = 60_000;
const builtins = new Set(builtinModules);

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

function isBuiltin(spec: string): boolean {
  return builtins.has(spec.startsWith('node:') ? spec.slice(5) : spec);
}

describe('push build options', () => {
  it('uses format esm, platform node and target node22', () => {
    expect(pushBuildOptions.format).toBe('esm');
    expect(pushBuildOptions.platform).toBe('node');
    expect(pushBuildOptions.target).toBe('node22');
  });
});

describe('push bundle', () => {
  it(
    'imports only Node built-ins, drops pg-native and matches the committed bytes',
    async () => {
      const result = await build({
        ...(pushBuildOptions as BuildOptions),
        outfile: join(root, 'dist', 'census-push.mjs'),
        write: false,
      });
      expect(result.outputFiles).toHaveLength(1);
      const output = Buffer.from(result.outputFiles![0]!.contents);
      const code = output.toString('utf8');

      const found = specifiers(code);
      expect(found.length).toBeGreaterThan(0);
      const outside = found.filter((spec) => !isBuiltin(spec));
      expect(outside).toEqual([]);
      expect(found.some((spec) => spec.includes('pg-native'))).toBe(false);

      const committed = await readFile(join(root, 'dist', 'census-push.mjs'));
      expect(output.equals(committed)).toBe(true);
    },
    TIMEOUT,
  );
});
