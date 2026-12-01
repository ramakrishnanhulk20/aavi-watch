// Shared generators and runner for the census-push property tests. Not a test file.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import fc from 'fast-check';
import {
  DEFAULT_CREDENTIAL,
  type RunContext,
  type RunOptions,
  type RunResult,
  type PushFiles,
  SOURCE_KEYS,
  beforeEarliest,
  breakJson,
  censusFailureLine,
  censusLine,
  dropField,
  enlarge,
  fieldFailureLine,
  fieldsLine,
  fractionalCount,
  inFuture,
  jsonl,
  mismatchedTotal,
  negativeCount,
  runWith,
  stampAt,
  unknownSource,
} from './pushDoubles.js';

export type FileKind = 'census' | 'fields';

export interface GeneratedFile {
  body: string;
  finalNewline: boolean;
}

export interface GeneratedFiles {
  census: GeneratedFile;
  fields: GeneratedFile;
  /** True when broken lines use a source and day that no accepted line uses. */
  isolated: boolean;
}

// Accepted lines use these days. Isolated broken lines use the next three.
const ACCEPTED_DAYS = 3;
const ISOLATED_FIRST_DAY = 3;
const SOURCES = SOURCE_KEYS.slice(0, 3);

type Breaker = (line: string) => string;

const CENSUS_BREAKERS: Breaker[] = [
  breakJson,
  (l) => dropField(l, 'total'),
  (l) => dropField(l, 'counts'),
  negativeCount,
  fractionalCount,
  mismatchedTotal,
  unknownSource,
  beforeEarliest,
  inFuture,
  enlarge,
  () => 'not json at all',
  () => '[]',
];

const FIELDS_BREAKERS: Breaker[] = [
  breakJson,
  (l) => dropField(l, 'hash'),
  (l) => dropField(l, 'fields'),
  unknownSource,
  beforeEarliest,
  inFuture,
  enlarge,
  () => '{}',
];

const acceptedSpec = fc.record({
  failure: fc.boolean(),
  source: fc.integer({ min: 0, max: SOURCES.length - 1 }),
  day: fc.integer({ min: 0, max: ACCEPTED_DAYS - 1 }),
  hour: fc.integer({ min: 0, max: 23 }),
  minute: fc.integer({ min: 0, max: 59 }),
  lead: fc.integer({ min: 0, max: 1000 }),
  unknown: fc.integer({ min: 0, max: 1000 }),
});

const brokenSpec = fc.record({
  breaker: fc.nat(),
  source: fc.integer({ min: 0, max: SOURCES.length - 1 }),
  day: fc.integer({ min: 0, max: ACCEPTED_DAYS - 1 }),
  hour: fc.integer({ min: 0, max: 23 }),
});

const itemSpec = fc.oneof(
  { weight: 5, arbitrary: acceptedSpec.map((spec) => ({ type: 'accepted' as const, spec })) },
  { weight: 3, arbitrary: brokenSpec.map((spec) => ({ type: 'broken' as const, spec })) },
);

type Item = typeof itemSpec extends fc.Arbitrary<infer T> ? T : never;

function buildLine(kind: FileKind, item: Item, isolated: boolean): string {
  if (item.type === 'accepted') {
    const s = item.spec;
    const source = SOURCES[s.source];
    const takenAt = stampAt(s.day, s.hour, s.minute);
    if (kind === 'census') {
      return s.failure
        ? censusFailureLine({ source, takenAt })
        : censusLine({ source, takenAt, counts: [s.lead, 0, s.unknown, 1] });
    }
    return s.failure
      ? fieldFailureLine({ source, takenAt })
      : fieldsLine({
          source,
          takenAt,
          fields: [
            { name: `f${s.lead}`, type: 'esriFieldTypeString' },
            { name: `g${s.unknown}`, type: 'esriFieldTypeInteger' },
          ],
        });
  }
  const s = item.spec;
  const source = SOURCES[s.source];
  const takenAt = stampAt(isolated ? ISOLATED_FIRST_DAY + s.day : s.day, s.hour);
  const base = kind === 'census' ? censusLine({ source, takenAt }) : fieldsLine({ source, takenAt });
  const breakers = kind === 'census' ? CENSUS_BREAKERS : FIELDS_BREAKERS;
  return breakers[s.breaker % breakers.length](base);
}

/** Files of 0 to 25 lines each, with a possible unterminated last line. 200 or more runs are meant. */
export const generatedFiles: fc.Arbitrary<GeneratedFiles> = fc
  .record({
    isolated: fc.boolean(),
    census: fc.array(itemSpec, { maxLength: 25 }),
    fields: fc.array(itemSpec, { maxLength: 25 }),
    censusEnd: fc.boolean(),
    fieldsEnd: fc.boolean(),
  })
  .map(({ isolated, census, fields, censusEnd, fieldsEnd }) => ({
    isolated,
    census: {
      body: jsonl(census.map((i) => buildLine('census', i, isolated)), censusEnd),
      finalNewline: censusEnd,
    },
    fields: {
      body: jsonl(fields.map((i) => buildLine('fields', i, isolated)), fieldsEnd),
      finalNewline: fieldsEnd,
    },
  }));

// The credential reader parses a posix path. On Windows a //?/C:/... data path passes those rules and still
// opens the real folder, and the credential goes into a folder under the working drive.
const dataArg = (ctx: RunContext): string =>
  process.platform === 'win32' ? '//?/' + ctx.dataDir.replaceAll('\\', '/') : ctx.dataDir;

/** `runWith` that also works on Windows. */
export async function runPosix(files: PushFiles, options: RunOptions = {}): Promise<RunResult> {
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
