// Covers the vendor records: scripts/vendor.json, package.json and package-lock.json name the tarball that
// is on disk, by its real hash, with no placeholder anywhere. Does not cover the package's exports, which
// tests/vendor.verify.property.test.ts owns.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const text = (name: string): string => readFileSync(join(root, name), 'utf8');

const HEX64 = /^[0-9a-f]{64}$/;
const PLACEHOLDER_WORDING =
  /placeholder|dummy|\btodo\b|\btbd\b|fixme|changeme|replace[-_ ]?me|not[-_ ]?yet|<[^>]*(sha|hash|tarball)[^>]*>|x{6,}/i;

// A hash that is all one character is the usual stand-in, so it is refused even though it is 64 hex characters.
function hashProblems(hash: unknown): string[] {
  if (typeof hash !== 'string' || !HEX64.test(hash)) return ['not-64-hex'];
  return new Set(hash).size === 1 ? ['repeated'] : [];
}

function wordingProblems(body: string): string[] {
  return PLACEHOLDER_WORDING.test(body) ? ['wording'] : [];
}

describe('the placeholder checks themselves', () => {
  it('flag every planted placeholder and pass a real hash', () => {
    expect(hashProblems('0'.repeat(64))).toEqual(['repeated']);
    expect(hashProblems('a'.repeat(64))).toEqual(['repeated']);
    expect(hashProblems('A'.repeat(64))).toEqual(['not-64-hex']);
    expect(hashProblems('abc')).toEqual(['not-64-hex']);
    expect(hashProblems(undefined)).toEqual(['not-64-hex']);
    expect(hashProblems(createHash('sha256').update('x').digest('hex'))).toEqual([]);
    for (const planted of ['"sha256": "PLACEHOLDER"', '"sha256": "<sha256 of tarball>"', 'TODO', 'dummy', 'xxxxxxxx', 'TBD', 'replace-me']) {
      expect(wordingProblems(planted), planted).toEqual(['wording']);
    }
  });
});

describe('the vendor records', () => {
  const vendor = JSON.parse(text('scripts/vendor.json')) as Record<string, unknown>;
  const pkg = JSON.parse(text('package.json')) as { dependencies: Record<string, string> };
  const lock = JSON.parse(text('package-lock.json')) as {
    packages: Record<string, { dependencies?: Record<string, string>; version?: string; resolved?: string; integrity?: string }>;
  };

  // **Validates: Requirements 1.3, 1.4, 16.14**
  it('records a 64 hex character hash that is not one repeated character', () => {
    expect(hashProblems(vendor.sha256)).toEqual([]);
  });

  it('holds no placeholder wording in scripts/vendor.json, package.json or package-lock.json', () => {
    for (const name of ['scripts/vendor.json', 'package.json', 'package-lock.json']) {
      expect(wordingProblems(text(name)), name).toEqual([]);
    }
  });

  // A placeholder can never equal the digest of the real file, so this catches any stand-in the wording check misses.
  it('records the SHA-256 and the sha512 integrity of the tarball that is on disk', () => {
    const bytes = readFileSync(join(root, vendor.file as string));
    expect(vendor.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    const entry = lock.packages['node_modules/@aavi/sources'];
    expect(entry?.integrity).toBe(`sha512-${createHash('sha512').update(bytes).digest('base64')}`);
  });

  // **Validates: Requirements 1.9**
  it('points package.json and package-lock.json at the tarball that scripts/vendor.json names', () => {
    const spec = `file:${vendor.file as string}`;
    expect(vendor.file).toBe('vendor/aavi-sources-0.12.0.tgz');
    expect(pkg.dependencies['@aavi/sources']).toBe(spec);
    expect(lock.packages['']?.dependencies?.['@aavi/sources']).toBe(spec);
    expect(lock.packages['node_modules/@aavi/sources']?.resolved).toBe(spec);
    expect(lock.packages['node_modules/@aavi/sources']?.version).toBe(vendor.version);
  });
});
