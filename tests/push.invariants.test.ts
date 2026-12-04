// Validates: Requirements 4.1, 6.1, 6.2, 6.3, 6.7, 6.8, 6.11, 7.2, 7.3, 7.6, 7.9, 7.10, 7.11, 8.4, 8.7, 9.3, 9.5, 10.3, 10.4, 10.5, 11.1, 11.2, 13.1, 13.11, 18.3, 18.13
import { readFileSync } from 'node:fs';
import { mkdir, symlink, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { capRows, MAX_ROWS } from '../src/push/pick.js';
import { CENSUS } from '../src/push/rows.js';
import {
  type RunContext,
  censusFailureLine,
  censusLine,
  censusRecord,
  enlarge,
  fakeDb,
  fieldsLine,
  jsonl,
  runWith,
  SOURCE_KEYS,
  stampAt,
} from './helpers/pushDoubles.js';
import { runPosix } from './helpers/pushGen.js';

// A passthrough wrapper: the real `open` still runs and every path it gets is recorded.
const opened = vi.hoisted(() => ({ paths: [] as string[] }));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const open = ((...args: Parameters<typeof actual.open>) => {
    opened.paths.push(String(args[0]));
    return actual.open(...args);
  }) as typeof actual.open;
  return { ...actual, default: { ...actual, open }, open };
});

const plain = (p: string): string =>
  p
    .replaceAll('\\', '/')
    .replace(/^\/\/\?\//, '')
    .replace(/^[a-zA-Z]:/, '')
    .replace(/^\/+/, '/')
    .toLowerCase();

const isWindows = process.platform === 'win32';
const [A, B] = SOURCE_KEYS;
const day0 = stampAt(0).slice(0, 10);
const summary = (out: string[], file: string): string => out.find((l) => l.startsWith(`${file} lines`)) ?? '';
const dataArg = (ctx: RunContext): string => (isWindows ? '//?/' + ctx.dataDir.replaceAll('\\', '/') : ctx.dataDir);
const opsFile = (name: string): string => readFileSync(resolve(import.meta.dirname, '..', 'ops', 'census-push', name), 'utf8');

describe('C16: a bad line never stops the run', () => {
  it('inserts the good rows around a bad line, counts it under a Reason_Code and goes on', async () => {
    const bad = JSON.stringify({ ...censusRecord({ source: A, takenAt: stampAt(1) }), total: 999 });
    const r = await runPosix({
      census: jsonl([censusLine({ source: A, takenAt: stampAt(0) }), bad, censusLine({ source: B, takenAt: stampAt(2) })]),
      fields: '',
    });
    expect(r.code).toBe(0);
    expect(summary(r.out, 'census.jsonl')).toMatch(/^census\.jsonl lines 3 refused bad-count=1 pending 0 inserted 2 /);
    const keys = r.db.inserts().flatMap((q) => q.values).filter((v) => v === A || v === B);
    expect([...keys].sort()).toEqual([A, B].sort());
  });

  it('passes a Failure_Row with null counts', async () => {
    const r = await runPosix({ census: jsonl([censusFailureLine({ source: A, takenAt: stampAt(0) })]), fields: '' });
    expect(r.code).toBe(0);
    expect(summary(r.out, 'census.jsonl')).toMatch(/refused 0 pending 0 inserted 1 /);
  });

  it('refuses a Success_Row with a null count', async () => {
    const record = censusRecord({ source: A, takenAt: stampAt(0) });
    (record.counts as Record<string, unknown>).lead = null;
    const line = JSON.stringify(record);
    const parsed = CENSUS.parse(line);
    expect(parsed.ok).toBe(false);

    const r = await runPosix({ census: jsonl([line]), fields: '' });
    expect(r.db.inserts()).toHaveLength(0);
    expect(summary(r.out, 'census.jsonl')).toMatch(/refused [a-z-]+=1 /);
  });
});

describe('C40: no output line leaks input or secrets', () => {
  const MARKER = 'PLANTED-MARKER-7Q';
  const ADDRESS = '742 Evergreen Terrace';
  const COORD = '41.878113,-87.629799';
  const CITY = 'Springfield-Raw-City';
  const SECRET = 'SECRET-PW-9f3a';
  const forbidden = [MARKER, ADDRESS, COORD, CITY, SECRET, 'db.example.test', 'postgres://'];

  const planted = (): { census: string; fields: string } => ({
    census: jsonl([
      censusLine({
        source: A,
        takenAt: stampAt(0),
        rawCounts: { [`${MARKER} ${ADDRESS} ${COORD} ${CITY}`]: 1 },
      }),
      JSON.stringify({ ...censusRecord({ source: B, takenAt: stampAt(1) }), source: `${ADDRESS} ${CITY}` }),
      `${MARKER} ${ADDRESS} not json`,
    ]),
    fields: jsonl([
      fieldsLine({ source: A, takenAt: stampAt(0), fields: [{ name: `${MARKER}${CITY}`, type: 'esriFieldTypeString' }] }),
    ]),
  });

  const everything = (r: Awaited<ReturnType<typeof runPosix>>): string => [...r.out, ...r.stdout, ...r.stderr].join('\n');

  it('prints none of the planted values on a normal run', async () => {
    const r = await runPosix(planted());
    const text = everything(r);
    for (const bad of forbidden) expect(text).not.toContain(bad);
    expect(r.out.length).toBeGreaterThan(0);
  });

  it('prints none of them after a thrown database error', async () => {
    for (const throwOn of ['insert', 'select'] as const) {
      const db = fakeDb({ throwWith: `${MARKER} ${ADDRESS} ${SECRET} postgres://writer:${SECRET}@db.example.test/aavi`, throwOn });
      const r = await runPosix(planted(), { db });
      const text = everything(r);
      for (const bad of forbidden) expect(text).not.toContain(bad);
      expect(r.out).toContain('census-push: fail db-error census.jsonl');
      expect(r.code).toBe(1);
    }
  });

  it('prints none of them when the connection fails', async () => {
    const r = await runPosix(planted(), { connectFails: `${MARKER} ${SECRET}` });
    const text = everything(r);
    for (const bad of forbidden) expect(text).not.toContain(bad);
    expect(r.out).toEqual(['census-push: fail db-error']);
  });
});

describe('C46: the input is read with least trust', () => {
  it.skipIf(isWindows)('refuses a symbolic link', async () => {
    const r = await runPosix(
      { census: jsonl([censusLine()]), fields: '' },
      {
        setup: async (ctx) => {
          await unlink(join(ctx.dataDir, 'census.jsonl'));
          await writeFile(join(ctx.dir, 'real.jsonl'), jsonl([censusLine()]));
          await symlink(join(ctx.dir, 'real.jsonl'), join(ctx.dataDir, 'census.jsonl'));
        },
      },
    );
    expect(r.out).toContain('census.jsonl refused symlink');
    expect(r.db.inserts()).toHaveLength(0);
    expect(r.code).toBe(1);
  });

  it('refuses a file with the wrong owner', async () => {
    const r = await runPosix({ census: jsonl([censusLine()]), fields: '' }, { ownerUid: 4_000_000 });
    expect(r.out).toContain('census.jsonl refused wrong-owner');
    expect(r.db.inserts()).toHaveLength(0);
    expect(r.code).toBe(1);
  });

  it('reads the tail of a file over 8,388,608 bytes and does not refuse it', async () => {
    const r = await runPosix({ census: Buffer.alloc(8_388_609, 0x61), fields: '' });
    expect(r.out).not.toContain('census.jsonl refused too-large');
    expect(summary(r.out, 'census.jsonl')).toMatch(/ skipped 1$/);
  });

  it('refuses a line over 65,536 bytes and still inserts the next one', async () => {
    const r = await runPosix({
      census: jsonl([enlarge(censusLine({ source: A, takenAt: stampAt(0) })), censusLine({ source: B, takenAt: stampAt(1) })]),
      fields: '',
    });
    expect(summary(r.out, 'census.jsonl')).toMatch(/lines 2 refused line-too-long=1 pending 0 inserted 1 /);
  });

  it('leaves an unterminated last line pending and does not insert it', async () => {
    const r = await runPosix({
      census: jsonl([censusLine({ source: A, takenAt: stampAt(0) }), censusLine({ source: B, takenAt: stampAt(1) })], false),
      fields: '',
    });
    expect(summary(r.out, 'census.jsonl')).toMatch(/lines 1 refused 0 pending 1 inserted 1 /);
    expect(r.db.inserts()[0].values).not.toContain(B);
  });

  it('keeps at most 2,000 rows per table', () => {
    const rows = Array.from({ length: MAX_ROWS + 5 }, (_, i) => ({
      source: `s${i % 7}`,
      day: new Date(Date.UTC(2026, 10, 17) + Math.floor(i / 7) * 86_400_000).toISOString().slice(0, 10),
    }));
    const { kept, capped } = capRows(rows, (row) => row);
    expect(kept).toHaveLength(2_000);
    expect(capped).toBe(5);
  });

  it('reads the credential from CREDENTIALS_DIRECTORY only', async () => {
    const files = { census: jsonl([censusLine()]), fields: '' };
    const argv = (ctx: RunContext): string[] => ['--data', dataArg(ctx), '--owner-uid', String(ctx.ownerUid)];
    // The credential file sits in credDir. Pointing other variables at it must not help.
    const without = await runWith(files, { argv, env: (ctx) => ({ HOME: ctx.credDir, PGPASSFILE: ctx.credDir, DATABASE_URL: 'postgres://x@y/z' }) });
    expect(without.out).toEqual(['census-push: fail no-credential']);
    expect(without.configs).toHaveLength(0);

    const relative = await runWith(files, { argv, env: { CREDENTIALS_DIRECTORY: 'cred' } });
    expect(relative.out).toEqual(['census-push: fail no-credential']);
    expect(relative.configs).toHaveLength(0);
  });

  it('runs the unit as aavi-census with the program in /opt/aavi-census', () => {
    const service = opsFile('aavi-census-push.service').split(/\r?\n/);
    expect(service).toContain('User=aavi-census');
    expect(service.some((l) => l.startsWith('ExecStart=') && l.includes(' /opt/aavi-census/census-push.mjs '))).toBe(true);
  });
});

describe('C47: only the two data files are read and a forged line is bounded', () => {
  it('opens the two data files and the credential file, and nothing else', async () => {
    opened.paths.length = 0;
    const r = await runPosix(
      { census: jsonl([censusLine()]), fields: jsonl([fieldsLine()]) },
      {
        setup: async (ctx) => {
          const runs = join(ctx.dataDir, 'agent-runs');
          await mkdir(runs, { recursive: true });
          await writeFile(join(runs, 'census.jsonl'), 'not data\n');
        },
      },
    );
    expect(r.code).toBe(0);
    const dataDir = plain(r.ctx.dataDir);
    const seen = opened.paths.map(plain);
    const inData = seen.filter((p) => p.startsWith(dataDir + '/'));
    expect(new Set(inData)).toEqual(new Set([`${dataDir}/census.jsonl`, `${dataDir}/fields.jsonl`, `${dataDir}/dropped.json`]));
    expect(seen.filter((p) => p.endsWith('/db-url'))).toHaveLength(1);
    expect(seen.filter((p) => !p.startsWith(dataDir + '/') && !p.endsWith('/db-url'))).toEqual([]);
  });

  it('turns many forged lines for one key into one row', async () => {
    const lines = Array.from({ length: 60 }, (_, i) => censusLine({ source: A, takenAt: stampAt(0, 1 + (i % 20), i % 60), counts: [i, 0, 0, 1] }));
    const r = await runPosix({ census: jsonl(lines), fields: '' });
    const insert = r.db.inserts();
    expect(insert).toHaveLength(1);
    expect(insert[0].values.filter((v) => v === A)).toHaveLength(1);
    expect(summary(r.out, 'census.jsonl')).toMatch(/lines 60 refused 0 pending 0 inserted 1 /);
  });

  it('never sends more than 2,000 rows and keeps the insert insert-only', async () => {
    const rows = Array.from({ length: 3_000 }, (_, i) => ({ source: `s${i}`, day: day0 }));
    expect(capRows(rows, (row) => row).kept).toHaveLength(2_000);
    const r = await runPosix({ census: jsonl([censusLine({ source: A })]), fields: '' });
    for (const q of r.db.inserts()) expect(q.text).toMatch(/ON CONFLICT \(source, day\) DO NOTHING$/);
  });

  it('keeps SQL text in a forged source out of every statement', async () => {
    const forged = JSON.stringify({ ...censusRecord({ source: A, takenAt: stampAt(0) }), source: "x'; DROP TABLE census_days; --" });
    const r = await runPosix({ census: jsonl([forged]), fields: '' });
    expect(r.db.queries).toHaveLength(0);
    expect(summary(r.out, 'census.jsonl')).toMatch(/refused unknown-source=1 /);
  });
});

describe('C48: the program can only insert-if-absent and read', () => {
  const insertRe = /^INSERT INTO \w+ \([^)]*\) VALUES .* ON CONFLICT \(source, day\) DO NOTHING$/s;

  it('sends only INSERT ... ON CONFLICT (source, day) DO NOTHING and SELECT', async () => {
    const r = await runPosix({
      census: jsonl([censusLine({ source: A, takenAt: stampAt(0) }), censusFailureLine({ source: B, takenAt: stampAt(0) })]),
      fields: jsonl([fieldsLine({ source: A, takenAt: stampAt(0) })]),
    });
    expect(r.db.queries.length).toBeGreaterThan(0);
    for (const q of r.db.queries) {
      expect(q.text.startsWith('SELECT') || insertRe.test(q.text)).toBe(true);
      expect(q.text).not.toMatch(/\b(UPDATE|DELETE|DROP|TRUNCATE|ALTER|BEGIN|COMMIT)\b|DO UPDATE/i);
    }
  });

  it('prints a differing stored row as differs and never updates it', async () => {
    const db = fakeDb({ alterStored: (row) => ({ ...row, lead: Number(row.lead) + 1, unknown: Number(row.unknown) - 1 }) });
    const line = censusLine({ source: A, takenAt: stampAt(0), counts: [1, 2, 3, 4] });
    await runPosix({ census: jsonl([line]), fields: '' }, { db });
    const before = structuredClone(db.stored('census_days').get(`${A}|${day0}`));
    const r = await runPosix({ census: jsonl([line]), fields: '' }, { db });
    expect(r.out).toContain(`differs ${A} ${day0}`);
    expect(db.stored('census_days').get(`${A}|${day0}`)).toEqual(before);
    expect(db.queries.some((q) => /UPDATE|DELETE/i.test(q.text))).toBe(false);
    expect(r.code).toBe(0);
  });

  it('exits with 1 when a key is missing after the insert', async () => {
    const r = await runPosix({ census: jsonl([censusLine({ source: A, takenAt: stampAt(0) })]), fields: '' }, { db: fakeDb({ dropAfterInsert: true }) });
    expect(r.out).toContain('census-push: fail db-error census.jsonl');
    expect(r.code).toBe(1);
  });
});
