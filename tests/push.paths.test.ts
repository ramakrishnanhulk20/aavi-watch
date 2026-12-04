// Covers the paths opened during a run: only the two data files, never agent-runs.
// Does not cover file contents or the database.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { censusLine, fieldsLine, jsonl } from './helpers/pushDoubles.js';
import { runPosix } from './helpers/pushGen.js';

// A passthrough wrapper: the real `open` still runs, and every path it gets is recorded.
// Vitest maps 'fs/promises' and 'node:fs/promises' to the same module, so one mock covers both.
const opened = vi.hoisted(() => ({ paths: [] as string[] }));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const open = ((...args: Parameters<typeof actual.open>) => {
    opened.paths.push(String(args[0]));
    return actual.open(...args);
  }) as typeof actual.open;
  return { ...actual, default: { ...actual, open }, open };
});

// Windows paths and the posix credential path are compared in one plain form.
const plain = (p: string): string =>
  p
    .replaceAll('\\', '/')
    .replace(/^\/\/\?\//, '')
    .replace(/^[a-zA-Z]:/, '')
    .replace(/^\/+/, '/')
    .toLowerCase();

describe('census-push opens only the two data files', () => {
  it('opens the census file, the fields file and the credential file, and nothing under agent-runs', async () => {
    opened.paths.length = 0;
    const result = await runPosix(
      { census: jsonl([censusLine()]), fields: jsonl([fieldsLine()]) },
      {
        setup: async (ctx) => {
          const runs = join(ctx.dataDir, 'agent-runs');
          await mkdir(runs, { recursive: true });
          await writeFile(join(runs, 'run-1.json'), '{}');
          await writeFile(join(runs, 'census.jsonl'), 'not data\n');
        },
      },
    );

    expect(result.code).toBe(0);

    const { dataDir } = result.ctx;
    const credentialDir = process.platform === 'win32' ? null : result.ctx.credDir;
    const allowed = new Set([
      plain(join(dataDir, 'census.jsonl')),
      plain(join(dataDir, 'fields.jsonl')),
      plain(join(dataDir, 'dropped.json')),
    ]);

    // The runner and the test setup open files too, so only paths inside the data folder
    // and the credential file name are judged. The credential folder is a temporary folder
    // that differs by platform, so the file is matched by its name and parent folder prefix.
    const seen = opened.paths.map(plain);
    const credentialPaths = seen.filter((p) => p.endsWith('/db-url'));
    const dataPaths = seen.filter((p) => p.startsWith(plain(dataDir) + '/'));

    expect(new Set(dataPaths)).toEqual(allowed);
    expect(dataPaths.filter((p) => p.includes('agent-runs'))).toEqual([]);
    expect(seen.filter((p) => p.includes('agent-runs'))).toEqual([]);

    // The credential file is allowed, and is the one other path a run opens.
    expect(credentialPaths).toHaveLength(1);
    if (credentialDir !== null) expect(credentialPaths[0]).toBe(plain(join(credentialDir, 'db-url')));

    const others = seen.filter((p) => !allowed.has(p) && !p.endsWith('/db-url'));
    expect(others).toEqual([]);
  });
});
