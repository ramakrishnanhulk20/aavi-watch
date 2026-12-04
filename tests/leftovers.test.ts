// Fails on names that earlier waves removed from use.
// The allow-list holds the files that name one on purpose.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..');
const FOLDERS = ['src', 'backend', 'ops', 'scripts', 'ui/src', 'tests'];
const SKIP = new Set(['node_modules', '__pycache__', 'dist']);
const EXTENSIONS = /\.(ts|tsx|mjs|js|py|sh|md|json|service|timer)$/;

// _startup_lock is not listed: backend/autofix.py still uses it as the event-loop lock.
const REMOVED = ['laterSuccessExists', 'LATER_RE', 'fix.lock', 'LOCK_FILE', 'lock_held', '_any_running', 'grant-read'];

const ALLOWED = new Set([
  'tests/leftovers.test.ts',
  'tests/onboard.script.test.ts',
  'tests/ops.readme.test.ts',
  'tests/ops.install.test.ts',
  'backend/tests/test_state.py',
  'ops/census-push/install.sh',
  'ops/census-push/strip-acl.py',
]);

function files(dir: string): string[] {
  const out: string[] = [];
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of names) {
    if (SKIP.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...files(full));
    else if (EXTENSIONS.test(name)) out.push(full);
  }
  return out;
}

describe('leftover scan', () => {
  it('src/push/store.ts holds no laterSuccessExists', () => {
    expect(readFileSync(join(root, 'src/push/store.ts'), 'utf8')).not.toContain('laterSuccessExists');
  });

  it('no removed name appears outside the allow-list', () => {
    const found: string[] = [];
    for (const folder of FOLDERS) {
      for (const file of files(join(root, folder))) {
        const rel = relative(root, file).split(sep).join('/');
        if (ALLOWED.has(rel)) continue;
        const text = readFileSync(file, 'utf8');
        for (const name of REMOVED) if (text.includes(name)) found.push(`${rel}: ${name}`);
      }
    }
    expect(found).toEqual([]);
  });

  it('no test title in tests/push.docs.test.ts says getfacl', () => {
    const text = readFileSync(join(root, 'tests/push.docs.test.ts'), 'utf8');
    const titles = [...text.matchAll(/\b(?:it|test|describe)(?:\.\w+)?\(\s*(['"`])((?:(?!\1).)*)\1/g)].map((m) => m[2]);
    expect(titles.filter((t) => /getfacl/i.test(t))).toEqual([]);
  });
});
