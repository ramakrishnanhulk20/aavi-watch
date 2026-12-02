// Covers failure lines becoming null-count rows, and refused lines counted by Reason_Code.
// Does not cover random inputs or the real database.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CENSUS_TABLE, FIELDS_TABLE } from '@aavi/sources';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CREDENTIAL,
  type RunContext,
  type RunOptions,
  censusFailureLine,
  censusLine,
  fieldFailureLine,
  fieldsLine,
  jsonl,
  negativeCount,
  runWith,
  SOURCE_KEYS,
  stampAt,
  unknownSource,
} from './helpers/pushDoubles.js';

// Same approach as push.files.test.ts: data and credential paths must be posix paths on Windows.
const dataArg = (ctx: RunContext): string =>
  process.platform === 'win32' ? '//?/' + ctx.dataDir.replaceAll('\\', '/') : ctx.dataDir;

async function run(given: Parameters<typeof runWith>[0], options: RunOptions = {}): ReturnType<typeof runWith> {
  // A missing file makes the exit code 1, so the file a case does not use is present and empty.
  const files = { census: '', fields: '', ...given };
  const argv = (ctx: RunContext): string[] => ['--data', dataArg(ctx), '--owner-uid', String(ctx.ownerUid)];
  if (process.platform !== 'win32') return runWith(files, { ...options, argv });
  const base = join(process.cwd(), '.vitest');
  await mkdir(base, { recursive: true });
  const credDir = await mkdtemp(join(base, 'cred-'));
  try {
    await writeFile(join(credDir, 'db-url'), DEFAULT_CREDENTIAL + '\n');
    const posixCred = credDir.slice(2).replaceAll('\\', '/');
    return await runWith(files, { ...options, argv, env: { CREDENTIALS_DIRECTORY: posixCred } });
  } finally {
    await rm(credDir, { recursive: true, force: true });
  }
}

const summary = (out: string[], file: string): string => out.find((l) => l.startsWith(`${file} lines`)) ?? '';

// The parameter list of one INSERT, cut into rows of the table's column count.
function rowsOf(values: unknown[], columns: readonly string[]): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  for (let at = 0; at < values.length; at += columns.length) {
    const row: Record<string, unknown> = {};
    columns.forEach((c, i) => {
      row[c] = values[at + i];
    });
    rows.push(row);
  }
  return rows;
}

const [A, B] = SOURCE_KEYS;
const COUNT_COLUMNS = ['total', 'lead', 'grr', 'unknown', 'non_lead'];

describe('push failure rows', () => {
  it('inserts a census failure line as one row with null counts and the failure status', async () => {
    const r = await run({
      census: jsonl([censusFailureLine({ source: A, takenAt: stampAt(0), failure: 'feed-error' })]),
    });
    expect(r.code).toBe(0);
    expect(summary(r.out, 'census.jsonl')).toBe(
      'census.jsonl lines 1 refused 0 pending 0 inserted 1 existing 0 differs 0 capped 0 skipped 0',
    );
    const rows = rowsOf(r.db.inserts()[0].values, CENSUS_TABLE.columns);
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe(A);
    expect(rows[0].status).toBe('feed-error');
    for (const c of COUNT_COLUMNS) expect(rows[0][c] ?? null).toBeNull();
  });

  it('inserts a field-list-failed line as one row with null counts and its status', async () => {
    const r = await run({ fields: jsonl([fieldFailureLine({ source: A, takenAt: stampAt(0) })]) });
    expect(r.code).toBe(0);
    expect(summary(r.out, 'fields.jsonl')).toBe(
      'fields.jsonl lines 1 refused 0 pending 0 inserted 1 existing 0 differs 0 capped 0 skipped 0',
    );
    const rows = rowsOf(r.db.inserts()[0].values, FIELDS_TABLE.columns);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('field-list-failed');
    expect(rows[0].field_count ?? null).toBeNull();
    expect(rows[0].fields_hash ?? null).toBeNull();
  });

  describe('refused census lines', () => {
    const later = (): string => censusLine({ source: B, takenAt: stampAt(1) });
    const badDay = (): string => censusLine({ source: A, takenAt: 'not-a-day' });
    const cases: Array<[string, () => string]> = [
      ['a negative count', () => negativeCount(censusLine({ source: A, takenAt: stampAt(0) }))],
      ['an unknown source key', () => unknownSource(censusLine({ source: A, takenAt: stampAt(0) }))],
      ['a bad day', badDay],
    ];

    for (const [name, build] of cases) {
      it(`refuses ${name}, counts it under a Reason_Code and inserts the lines after it`, async () => {
        const r = await run({ census: jsonl([build(), later()]) });
        expect(r.code).toBe(0);
        const line = summary(r.out, 'census.jsonl');
        expect(line).toMatch(/^census\.jsonl lines 2 refused [a-z][a-z0-9-]*=1 pending 0 inserted 1 /);
        const rows = rowsOf(r.db.inserts()[0].values, CENSUS_TABLE.columns);
        expect(rows).toHaveLength(1);
        expect(rows[0].source).toBe(B);
      });
    }

    it('uses the package Reason_Code for each kind of refusal', async () => {
      const codes: string[] = [];
      for (const [, build] of cases) {
        const r = await run({ census: jsonl([build()]) });
        const m = /refused ([a-z][a-z0-9-]*)=1/.exec(summary(r.out, 'census.jsonl'));
        codes.push(m ? m[1] : '');
        expect(r.db.inserts()).toHaveLength(0);
      }
      expect(codes[0]).toBe('bad-count');
      expect(codes[1]).toBe('unknown-source');
      expect(codes[2]).not.toBe('');
    });
  });

  it('refuses a bad field line and inserts the field lines after it', async () => {
    const bad = JSON.stringify({ source: 'nowhere', takenAt: stampAt(0), failure: 'field-list-failed' });
    const r = await run({ fields: jsonl([bad, fieldsLine({ source: B, takenAt: stampAt(1) })]) });
    expect(summary(r.out, 'fields.jsonl')).toMatch(/lines 2 refused unknown-source=1 pending 0 inserted 1 /);
  });
});
