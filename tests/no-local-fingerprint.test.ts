// Scans src/ for a locally defined fingerprint or count-drop rule. Re-exporting or calling the package function is allowed.
// Does not run any code: tests/countdrop.property.test.ts checks that the census follows the package's countDrops output.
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

// Comments may name the rule they leave to the package, so only code is scanned for the arithmetic.
function codeOf(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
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

describe('no local count-drop rule', () => {
  // **Validates: Requirements 3.2, 3.4**
  it('has no fellSharply anywhere in src/', () => {
    expect(sourceFiles(src).filter((f) => /fellSharply/.test(readFileSync(f, 'utf8')))).toEqual([]);
  });

  // **Validates: Requirements 3.2, 3.4**
  it('defines no count-drop function of its own', () => {
    const definition = /(function\s+countDrops?\s*[(<])|((const|let|var)\s+countDrops?\s*[=:])/;
    expect(sourceFiles(src).filter((f) => definition.test(readFileSync(f, 'utf8')))).toEqual([]);
  });

  // The package's rule is "after * 10 < before * 9". A threshold written here, in any of its usual forms,
  // would be a second rule that can disagree with the site.
  // **Validates: Requirements 3.2, 3.4**
  it('holds no ten-percent threshold arithmetic', () => {
    const threshold = /[*/]\s*(?:9|10)n?\b|\b(?:9|10)n?\s*\*|\b0\.[19]\b(?!\.)|\b1\.1\b(?!\.)/;
    const offenders = sourceFiles(src).filter((f) => threshold.test(codeOf(readFileSync(f, 'utf8'))));
    expect(offenders).toEqual([]);
  });

  // **Validates: Requirements 3.1**
  it('takes countDrops from the package in the census entry and the run', () => {
    expect(readFileSync(join(src, 'census.ts'), 'utf8')).toMatch(/countDrops:\s*sources\.countDrops/);
    expect(readFileSync(join(src, 'run.ts'), 'utf8')).toMatch(/countDrops as packageCountDrops[\s\S]*from '@aavi\/sources'/);
  });
});
