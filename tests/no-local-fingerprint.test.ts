// Scans src/ for a locally defined fingerprint. Re-exporting the package function is allowed.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = join(dirname(dirname(fileURLToPath(import.meta.url))), 'src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sourceFiles(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : [],
  );
}

describe('no local fingerprint function', () => {
  // **Validates: Requirements 5.4**
  it('defines no fingerprint function in src/', () => {
    const definition = /(function\s+\w*ingerprint\w*\s*[(<])|((const|let|var)\s+\w*ingerprint\w*\s*[=:])/i;
    const offenders = sourceFiles(src).filter((f) => definition.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('does not hash field lists itself', () => {
    const offenders = sourceFiles(src).filter((f) => {
      const text = readFileSync(f, 'utf8');
      return /fields/.test(text) && /createHash/.test(text);
    });
    expect(offenders).toEqual([]);
  });
});
