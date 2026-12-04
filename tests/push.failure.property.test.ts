// Covers Property 4: failure lines are rows, inserted with null counts and not refused.
// Does not cover rule-breaking lines or the real database.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CENSUS, FIELDS } from '../src/push/rows.js';
import { PROCESS_TEST_TIMEOUT } from './helpers/timeout.js';
import {
  CENSUS_FAILURE_KINDS,
  DEFAULT_CREDENTIAL,
  type RunContext,
  SOURCE_KEYS,
  censusFailureLine,
  fakeDb,
  fieldFailureLine,
  jsonl,
  lastUsableDayOffset,
  runWith,
  stampAt,
} from './helpers/pushDoubles.js';

// Parsing a data path uses posix rules on purpose. On Windows a //?/C:/... path passes them and still opens the real folder.
const dataArg = (ctx: RunContext): string =>
  process.platform === 'win32' ? '//?/' + ctx.dataDir.replaceAll('\\', '/') : ctx.dataDir;

// The credential reader also needs a posix path. On Windows the temporary folder is on another drive than
// the working folder, so the credential goes into a folder under the working drive and is removed after the run.
async function run(files: Parameters<typeof runWith>[0], db: ReturnType<typeof fakeDb>): ReturnType<typeof runWith> {
  const argv = (ctx: RunContext): string[] => ['--data', dataArg(ctx), '--owner-uid', String(ctx.ownerUid)];
  if (process.platform !== 'win32') return runWith(files, { db, argv });
  const base = join(process.cwd(), '.vitest');
  await mkdir(base, { recursive: true });
  const credDir = await mkdtemp(join(base, 'cred-'));
  try {
    await writeFile(join(credDir, 'db-url'), DEFAULT_CREDENTIAL + '\n');
    const posixCred = credDir.slice(2).replaceAll('\\', '/');
    return await runWith(files, { db, argv, env: { CREDENTIALS_DIRECTORY: posixCred } });
  } finally {
    await rm(credDir, { recursive: true, force: true });
  }
}

const lastDay = Math.max(0, lastUsableDayOffset());
const stamps = fc
  .record({
    day: fc.integer({ min: 0, max: lastDay }),
    hour: fc.integer({ min: 0, max: 23 }),
    minute: fc.integer({ min: 0, max: 59 }),
  })
  .map(({ day, hour, minute }) => stampAt(day, hour, minute));
const sources = fc.constantFrom(...SOURCE_KEYS);

describe('Property 4: Failure lines are rows', () => {
  /** **Validates: Requirements 7.9, 8.8, 18.10** */
  it('parses a census failure line to a row with the failure kind as status and null counts', () => {
    fc.assert(
      fc.property(sources, stamps, fc.constantFrom(...CENSUS_FAILURE_KINDS), (source, takenAt, failure) => {
        const parsed = CENSUS.parse(censusFailureLine({ source, takenAt, failure }));
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        expect(parsed.row.status).toBe(failure);
        expect(parsed.row.total).toBeNull();
        expect(parsed.row.counts).toBeNull();
      }),
      { numRuns: 200 },
    );
  }, PROCESS_TEST_TIMEOUT);

  /** **Validates: Requirements 7.9, 8.8, 18.10** */
  it('parses a field-list-failed line to a row with that status', () => {
    fc.assert(
      fc.property(sources, stamps, (source, takenAt) => {
        const parsed = FIELDS.parse(fieldFailureLine({ source, takenAt }));
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        expect(parsed.row.status).toBe('field-list-failed');
        expect(parsed.row.fieldCount).toBeNull();
        expect(parsed.row.fieldsHash).toBeNull();
      }),
      { numRuns: 200 },
    );
  }, PROCESS_TEST_TIMEOUT);

  /** **Validates: Requirements 7.9, 8.8, 18.10** */
  it('inserts a lone failure line with null counts and refuses nothing', async () => {
    await fc.assert(
      fc.asyncProperty(sources, stamps, fc.constantFrom(...CENSUS_FAILURE_KINDS), async (source, takenAt, failure) => {
        const db = fakeDb();
        const r = await run(
          {
            census: jsonl([censusFailureLine({ source, takenAt, failure })]),
            fields: jsonl([fieldFailureLine({ source, takenAt })]),
          },
          db,
        );
        expect(r.code).toBe(0);
        expect(r.out).toContain('census.jsonl lines 1 refused 0 pending 0 inserted 1 existing 0 differs 0 capped 0 skipped 0');
        expect(r.out).toContain('fields.jsonl lines 1 refused 0 pending 0 inserted 1 existing 0 differs 0 capped 0 skipped 0');

        const census = [...db.stored('census_days').values()];
        expect(census).toHaveLength(1);
        expect(census[0]).toMatchObject({
          source,
          day: takenAt.slice(0, 10),
          status: failure,
          total: null,
          lead: null,
          grr: null,
          unknown: null,
          non_lead: null,
        });

        const fields = [...db.stored('field_days').values()];
        expect(fields).toHaveLength(1);
        expect(fields[0]).toMatchObject({ source, day: takenAt.slice(0, 10), status: 'field-list-failed' });
      }),
      { numRuns: 200 },
    );
  }, 120_000);
});
