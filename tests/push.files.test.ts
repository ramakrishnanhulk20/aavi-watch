// Covers the input file checks with real temporary files. Symlink and FIFO cases skip on Windows.
// Does not cover the database or the credential.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROCESS_TEST_TIMEOUT } from './helpers/timeout.js';
import {
  DEFAULT_CREDENTIAL,
  type RunContext,
  type RunOptions,
  censusLine,
  fieldsLine,
  jsonl,
  padToBytes,
  runWith,
  SOURCE_KEYS,
  stampAt,
} from './helpers/pushDoubles.js';

const LIMIT = 8_388_608;
const posixOnly = process.platform === 'win32';

// Parsing a data path uses posix rules on purpose. On Windows a //?/C:/... path passes them and still opens the real folder.
const dataArg = (ctx: RunContext): string =>
  process.platform === 'win32' ? '//?/' + ctx.dataDir.replaceAll('\\', '/') : ctx.dataDir;

// The credential reader also needs a posix path. On Windows the temporary folder is on another drive than
// the working folder, so the credential goes into a folder under the working drive and is removed after the run.
async function run(files: Parameters<typeof runWith>[0], options: RunOptions = {}): ReturnType<typeof runWith> {
  const argv = (ctx: RunContext): string[] => [
    '--data',
    dataArg(ctx),
    '--owner-uid',
    String(options.ownerUid ?? ctx.ownerUid),
  ];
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
const good = (): string => censusLine({ takenAt: stampAt(0) });
const goodFields = (): string => fieldsLine({ takenAt: stampAt(0) });

const censusSummary = (out: string[]): string => out.find((l) => l.startsWith('census.jsonl lines')) ?? '';
const fieldsSummary = (out: string[]): string => out.find((l) => l.startsWith('fields.jsonl lines')) ?? '';

describe('push input files', () => {
  it('reads a good file and exits 0', async () => {
    const r = await run({ census: jsonl([good()]), fields: jsonl([goodFields()]) });
    expect(r.code).toBe(0);
    expect(censusSummary(r.out)).toBe('census.jsonl lines 1 refused 0 pending 0 inserted 1 existing 0 differs 0 capped 0 skipped 0');
    expect(fieldsSummary(r.out)).toContain('inserted 1');
  });

  it('reports a missing file and still runs the other one', async () => {
    const r = await run({ census: null, fields: jsonl([goodFields()]) });
    expect(r.out).toContain('census.jsonl refused missing');
    expect(fieldsSummary(r.out)).toContain('inserted 1');
    expect(r.code).toBe(1);
  });

  it('refuses a file owned by another uid', async () => {
    const r = await run({ census: jsonl([good()]), fields: jsonl([goodFields()]) }, { ownerUid: 987_654 });
    expect(r.out).toContain('census.jsonl refused wrong-owner');
    expect(r.out).toContain('fields.jsonl refused wrong-owner');
    expect(r.db.inserts()).toHaveLength(0);
    expect(r.code).toBe(1);
  });

  it('reads a file of exactly 8,388,608 bytes', async () => {
    const line = padToBytes(good(), 65_535);
    expect(Buffer.byteLength(line)).toBe(65_535);
    const body = jsonl(Array.from({ length: LIMIT / 65_536 }, () => line));
    expect(Buffer.byteLength(body)).toBe(LIMIT);
    const r = await run({ census: body, fields: jsonl([goodFields()]) });
    expect(r.out).not.toContain('census.jsonl refused too-large');
    expect(censusSummary(r.out)).toContain(`lines ${LIMIT / 65_536} refused 0`);
    expect(censusSummary(r.out)).toContain('inserted 1');
    expect(r.code).toBe(0);
  });

  it('reads the tail of a file of 8,388,609 bytes and reports one skipped byte', async () => {
    const line = padToBytes(good(), 65_535);
    const body = jsonl(Array.from({ length: LIMIT / 65_536 }, () => line)) + '\n';
    expect(Buffer.byteLength(body)).toBe(LIMIT + 1);
    const r = await run({ census: body, fields: jsonl([goodFields()]) });
    expect(r.out).not.toContain('census.jsonl refused too-large');
    expect(censusSummary(r.out)).toBe(
      `census.jsonl lines ${LIMIT / 65_536 - 1} refused 0 pending 0 inserted 1 existing 0 differs 0 capped 0 skipped 1`,
    );
    expect(fieldsSummary(r.out)).toContain('inserted 1');
    expect(r.code).toBe(0);
  });

  it('parses a line of exactly 65,536 bytes', async () => {
    const line = padToBytes(good(), 65_536);
    expect(Buffer.byteLength(line)).toBe(65_536);
    const r = await run({ census: jsonl([line]) });
    expect(censusSummary(r.out)).toContain('lines 1 refused 0');
    expect(censusSummary(r.out)).toContain('inserted 1');
  });

  it('refuses a line of 65,537 bytes and still reads the lines after it', async () => {
    const big = padToBytes(good(), 65_537);
    expect(Buffer.byteLength(big)).toBe(65_537);
    const next = censusLine({ source: SOURCE_KEYS[0], takenAt: stampAt(1) });
    const r = await run({ census: jsonl([big, next]), fields: jsonl([goodFields()]) });
    expect(censusSummary(r.out)).toContain('lines 2 refused line-too-long=1');
    expect(censusSummary(r.out)).toContain('inserted 1');
    expect(r.code).toBe(0);
  });

  it('leaves a last line without a newline pending and sends nothing for it', async () => {
    const first = censusLine({ takenAt: stampAt(0) });
    const last = censusLine({ takenAt: stampAt(1) });
    const r = await run({ census: jsonl([first, last], false) });
    expect(censusSummary(r.out)).toBe('census.jsonl lines 1 refused 0 pending 1 inserted 1 existing 0 differs 0 capped 0 skipped 0');
    const sent = r.db.inserts()[0].values;
    expect(sent).toContain(stampAt(0).slice(0, 10));
    expect(sent).not.toContain(stampAt(1).slice(0, 10));
  });

  it('sends nothing when the only line has no newline', async () => {
    const r = await run({ census: jsonl([good()], false) });
    expect(censusSummary(r.out)).toBe('census.jsonl lines 0 refused 0 pending 1 inserted 0 existing 0 differs 0 capped 0 skipped 0');
    expect(r.db.inserts()).toHaveLength(0);
  });

  it('refuses a folder named census.jsonl', async () => {
    const r = await run(
      { census: null, fields: jsonl([goodFields()]) },
      { setup: (ctx) => mkdir(join(ctx.dataDir, 'census.jsonl')) },
    );
    // Windows cannot open a folder for reading, so the reason differs there.
    const reason = process.platform === 'win32' ? /refused (not-regular|unreadable)$/ : /refused not-regular$/;
    expect(r.out.find((l) => l.startsWith('census.jsonl refused'))).toMatch(reason);
    expect(fieldsSummary(r.out)).toContain('inserted 1');
    expect(r.code).toBe(1);
  });

  describe.skipIf(posixOnly)('posix file kinds', () => {
    it('refuses a symbolic link to a good file and still runs the other file', async () => {
      const r = await run(
        { census: null, fields: jsonl([goodFields()]) },
        {
          setup: async (ctx) => {
            const target = join(ctx.dir, 'real.jsonl');
            await writeFile(target, jsonl([good()]));
            await symlink(target, join(ctx.dataDir, 'census.jsonl'));
          },
        },
      );
      expect(r.out).toContain('census.jsonl refused symlink');
      expect(fieldsSummary(r.out)).toContain('inserted 1');
      expect(r.code).toBe(1);
    });

    it('refuses a FIFO without hanging', async () => {
      const r = await run(
        { census: null, fields: jsonl([goodFields()]) },
        { setup: (ctx) => void execFileSync('mkfifo', [join(ctx.dataDir, 'census.jsonl')]) },
      );
      expect(r.out).toContain('census.jsonl refused not-regular');
      expect(fieldsSummary(r.out)).toContain('inserted 1');
      expect(r.code).toBe(1);
    });
  });
}, PROCESS_TEST_TIMEOUT);
