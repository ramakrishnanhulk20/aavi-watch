// Does not cover bundle size, rendering or runtime behaviour, only the import specifiers.
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

const EXTERNALS = [
  'react',
  'react-dom',
  'react/jsx-runtime',
  '@kirocrew/app-sdk',
  '@kirocrew/app-sdk/ui',
  'lucide-react',
];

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

describe('ui bundle', () => {
  it('imports only the stated externals', async () => {
    const code = await readFile(join(root, 'ui', 'dist', 'index.mjs'), 'utf8');
    const found = specifiers(code);
    expect(found.length).toBeGreaterThan(0);
    const outside = [...new Set(found)].filter((s) => !EXTERNALS.includes(s));
    expect(outside).toEqual([]);
  });

  it('flags a specifier outside the externals', () => {
    const found = specifiers('import x from "lodash";\nimport { a } from "react";');
    expect(found).toEqual(['lodash', 'react']);
    expect(found.filter((s) => !EXTERNALS.includes(s))).toEqual(['lodash']);
  });
});
