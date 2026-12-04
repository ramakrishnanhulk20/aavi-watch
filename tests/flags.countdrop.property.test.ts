// Covers toCountDropRecord (Property 9), the keys of stored records (Property 10) and marker strings (Property 41).
// A Python driver writes the Lease through lease.py's command line and the End_Line through autofix._finish_if_ended.
// Does not cover choose_key, or a lease key or Crew status that is itself address-shaped: neither comes from city data.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import type { CountDrop, FieldInfo, SourceSpec } from '@aavi/sources';
import { toCountDropRecord } from '../src/flags.js';
import { run, type CensusResult, type Deps } from '../src/run.js';
import { KEY, makeDeps, makeFakeFiles, makeFakeRegistry, makeFieldListDouble } from './helpers/doubles.js';
import { SOURCE_KEYS } from './helpers/pushDoubles.js';
import { PROCESS_TEST_TIMEOUT } from './helpers/timeout.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIELDS_PATH = join('app', 'data', 'fields.jsonl');
const FLAGS_PATH = join('app', 'data', 'flags.json');
const RUNS = { numRuns: 100 };
const DAY_MS = 86_400_000;
const FIRST_DAY = Date.UTC(2026, 10, 17);
const dayAt = (offset: number): string => new Date(FIRST_DAY + offset * DAY_MS).toISOString().slice(0, 10);
const NEW_DAY = dayAt(4);
const OLD_DAY = dayAt(3);

const FIELD_FLAG_KEYS = ['added', 'changedCodes', 'changedTypes', 'newHash', 'oldHash', 'removed', 'since'];
const COUNT_DROP_KEYS = ['drops', 'kind', 'since'];
const DROP_KEYS = ['after', 'afterDay', 'before', 'beforeDay', 'count'];
const LEASE_KEYS = ['by', 'expiresAt', 'key', 'kind', 'startedAt'];
const END_KEYS = ['at', 'key', 'kind', 'startedAt', 'status'];
const sortedKeys = (v: unknown): string[] => Object.keys(v as object).sort();

// A fall of more than 10 percent from a positive base, in the contract's own integer test.
const genFall = fc
  .record({ count: fc.constantFrom<'lead' | 'unknown'>('lead', 'unknown'), before: fc.integer({ min: 1, max: 1_000_000_000 }) })
  .chain(({ count, before }) =>
    fc.record({ count: fc.constant(count), before: fc.constant(before), after: fc.integer({ min: 0, max: Math.floor((before * 9 - 1) / 10) }) }),
  );
const genFell = fc.uniqueArray(genFall, { selector: (f) => f.count, minLength: 1, maxLength: 2 });

// Entries in day order, each with an earlier base day, as countDrops lists them.
const genOutput: fc.Arbitrary<CountDrop[]> = fc.uniqueArray(fc.integer({ min: 1, max: 60 }), { maxLength: 6 }).chain((offsets) => {
  const days = [...offsets].sort((a, b) => a - b);
  return fc.tuple(
    ...days.map((o) => fc.record({ day: fc.constant(dayAt(o)), baseDay: fc.integer({ min: 0, max: o - 1 }).map(dayAt), fell: genFell })),
  );
});

describe('toCountDropRecord', () => {
  // Feature: crew-fixes-2, Property 9: Count-drop record names exactly the fallen counts
  // **Validates: Requirements 3.1, 3.3, 3.6**
  it('Property 9: lists each count an entry says fell, with its values and days, and nothing else', () => {
    fc.assert(
      fc.property(genOutput, fc.string(), fc.string(), (output, source, otherSource) => {
        const record = toCountDropRecord(source, output);
        if (output.length === 0) {
          expect(record).toBeNull();
          return;
        }
        const drops = output.flatMap((e) =>
          e.fell.map((f) => ({ count: f.count, before: f.before, after: f.after, beforeDay: e.baseDay, afterDay: e.day })),
        );
        expect(record).toEqual({ kind: 'count-drop', since: output[output.length - 1]!.day, drops });
        expect(toCountDropRecord(otherSource, output)).toEqual(record);
      }),
      RUNS,
    );
  }, PROCESS_TEST_TIMEOUT);
});

function censusResult(source: string, day: string, lead: number, unknown: number, extra: Record<string, unknown> = {}): CensusResult {
  return {
    source,
    takenAt: `${day}T06:00:00.000Z`,
    version: '0.12.0',
    basis: 'city class',
    total: lead + unknown,
    counts: { lead, 'galvanized-requiring-replacement': 0, unknown, 'non-lead': 0 },
    rawCounts: {},
    ...extra,
  } as CensusResult;
}

const censusText = (results: CensusResult[]): string => results.map((r) => JSON.stringify(r) + '\n').join('');

// Extra keys a package or a city could add. None of them may reach a stored record.
const genExtras = fc.dictionary(fc.constantFrom('note', 'share', 'address', 'raw', 'where'), fc.oneof(fc.string(), fc.integer()), {
  maxKeys: 3,
});

describe('Property 10: stored records hold only their declared keys', () => {
  const genCoded = fc.uniqueArray(fc.record({ code: fc.string({ maxLength: 4 }), label: fc.string({ maxLength: 4 }) }), {
    selector: (c) => c.code,
    maxLength: 3,
  });
  const genFieldList = fc.uniqueArray(
    fc.record({ name: fc.stringMatching(/^[a-x]{1,6}$/), type: fc.constantFrom('esriFieldTypeString', 'esriFieldTypeInteger'), codes: genCoded }, { requiredKeys: ['name', 'type'] }),
    { selector: (f) => f.name, maxLength: 5 },
  );

  // Feature: crew-fixes-2, Property 10: Stored records hold only their declared fields
  // **Validates: Requirements 3.4**
  it('a Field_Flag written by run() holds exactly its seven keys', async () => {
    await fc.assert(
      fc.asyncProperty(genFieldList, genFieldList, genExtras, genExtras, async (before, after, fieldExtra, codeExtra) => {
        const fake = makeFakeFiles();
        await fake.files.write(FIELDS_PATH, JSON.stringify({ source: KEY, takenAt: `${OLD_DAY}T06:00:00.000Z`, fields: before, hash: 'h' }) + '\n');
        // The added field "zz" makes sure the run has a change to flag.
        const added: (typeof after)[number] = { name: 'zz', type: 'esriFieldTypeString' };
        const next = [...after, added].map((f) => ({
          ...fieldExtra,
          ...f,
          ...(f.codes === undefined ? {} : { codes: f.codes.map((c) => ({ ...codeExtra, ...c })) }),
        }));
        const deps: Deps = {
          ...makeDeps({ census: async () => censusResult(KEY, NEW_DAY, 1, 1), appFolder: 'app', out: () => {}, files: fake.files }),
          queryFieldList: makeFieldListDouble({ [KEY]: { kind: 'fields', fields: next as unknown as FieldInfo[] } }).queryFieldList,
        };
        await run(deps);
        const flags = JSON.parse((await fake.files.read(FLAGS_PATH))!) as Record<string, unknown>;
        expect(sortedKeys(flags)).toEqual([KEY]);
        expect(sortedKeys(flags[KEY])).toEqual(FIELD_FLAG_KEYS);
      }),
      RUNS,
    );
  }, PROCESS_TEST_TIMEOUT);

  // Feature: crew-fixes-2, Property 10: Stored records hold only their declared fields
  // **Validates: Requirements 3.4**
  it('a Count_Drop_Flag written by run() holds kind, since and drops, and each drop its five keys', async () => {
    const genPadded = fc.array(fc.tuple(genFell, genExtras, genExtras), { minLength: 1, maxLength: 3 });
    await fc.assert(
      fc.asyncProperty(genPadded, async (entries) => {
        const output = entries.map(([fell, entryExtra, fallExtra]) => ({
          ...entryExtra,
          day: NEW_DAY,
          baseDay: OLD_DAY,
          fell: fell.map((f) => ({ ...fallExtra, ...f })),
        })) as CountDrop[];
        const fake = makeFakeFiles({ prior: censusText([censusResult(KEY, OLD_DAY, 100, 100)]) });
        const deps: Deps = {
          ...makeDeps({ census: async () => censusResult(KEY, NEW_DAY, 1, 1), appFolder: 'app', out: () => {}, files: fake.files }),
          countDrops: () => output,
        };
        await run(deps);
        const flags = JSON.parse((await fake.files.read(FLAGS_PATH))!) as Record<string, { drops: unknown[] }>;
        expect(sortedKeys(flags[KEY])).toEqual(COUNT_DROP_KEYS);
        expect(flags[KEY]!.drops.length).toBe(entries.reduce((n, [fell]) => n + fell.length, 0));
        for (const drop of flags[KEY]!.drops) expect(sortedKeys(drop)).toEqual(DROP_KEYS);
      }),
      RUNS,
    );
  }, PROCESS_TEST_TIMEOUT);
});

// One Python process runs every case: lease.py's command-line entry writes the Lease, then a lease written by
// the App is ended through autofix._finish_if_ended with a finished Fix_Job, as Crew reports it.
const DRIVER = String.raw`
import json, os, shutil, sys, tempfile
from datetime import datetime, timedelta, timezone

root, cases_path, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
sys.path.insert(0, root)
from backend.tests import fake_aiohttp
fake_aiohttp.install()
from backend import autofix, lease, state
from backend.tests import autofix_fakes as fakes

BASE = datetime(2026, 11, 20, 6, 0, 0, tzinfo=timezone.utc)
FORMAT = "%Y-%m-%dT%H:%M:%SZ"
results = []
work = tempfile.mkdtemp()
try:
    with open(cases_path, encoding="utf-8") as handle:
        cases = json.load(handle)
    for i, case in enumerate(cases):
        folder = os.path.join(work, "c%d" % i)
        lease_dir = os.path.join(folder, "lease")
        os.makedirs(lease_dir)
        code = lease.main(["write", case["kind"], case["key"], case["by"], "--state-dir", lease_dir])
        lease_path = os.path.join(lease_dir, lease.LEASE_NAME)
        lease_text = None
        if os.path.exists(lease_path):
            with open(lease_path, encoding="utf-8") as handle:
                lease_text = handle.read()
        ctx = fakes.make_ctx(folder, jobs=[fakes.fix_job(**case["jobExtra"])])
        state.ensure_state_folder(state.STATE_FOLDER)
        started = BASE + timedelta(seconds=case["startOffset"])
        lease.write_lease(state.STATE_FOLDER, "fix", case["endKey"], started, "app")
        entry = dict(case["ledgerExtra"])
        entry["startedAt"] = started.strftime(FORMAT)
        fakes.write_ledger(ctx, {case["endKey"]: entry})
        ran = started + timedelta(seconds=case["ranOffset"])
        ctx.cron.finish("job-1", case["status"], run_ts=ran.strftime(FORMAT))
        autofix._finish_if_ended(ctx, ran + timedelta(seconds=case["nowOffset"]))
        results.append({"leaseExit": code, "lease": lease_text, "ends": fakes.read_runs(ctx)})
        fakes.restore_paths()
finally:
    fakes.restore_paths()
    shutil.rmtree(work, ignore_errors=True)
with open(out_path, "w", encoding="utf-8") as handle:
    json.dump(results, handle)
`;

interface PythonCase {
  kind: 'fix' | 'onboard';
  key: string;
  by: 'app' | 'script';
  endKey: string;
  status: string | number;
  startOffset: number;
  ranOffset: number;
  nowOffset: number;
  jobExtra: Record<string, unknown>;
  ledgerExtra: Record<string, unknown>;
}

interface PythonResult {
  leaseExit: number;
  lease: string | null;
  ends: string[];
}

// On Windows, python3 can be a Store alias that exits 1, so it is probed first, as scripts/test-py.mjs does.
function pythonCommand(): string {
  for (const command of ['python3', 'python']) {
    const probe = spawnSync(command, ['-c', 'pass'], { stdio: 'ignore' });
    if (!probe.error && probe.status === 0) return command;
  }
  throw new Error('python not found');
}

const work = mkdtempSync(join(tmpdir(), 'aavi-countdrop-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

function runDriver(cases: PythonCase[], name: string): PythonResult[] {
  const driver = join(work, 'driver.py');
  const casesPath = join(work, `${name}-cases.json`);
  const outPath = join(work, `${name}-out.json`);
  writeFileSync(driver, DRIVER);
  writeFileSync(casesPath, JSON.stringify(cases));
  const result = spawnSync(pythonCommand(), ['-I', '-B', driver, ROOT, casesPath, outPath], { encoding: 'utf8' });
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  return JSON.parse(readFileSync(outPath, 'utf8')) as PythonResult[];
}

// Extra job and ledger keys use names Crew and the App do not read, so the run still ends normally.
const genJobExtra = fc.dictionary(fc.constantFrom('description', 'last_output', 'note'), fc.string({ maxLength: 20 }), { maxKeys: 3 });
const genLedgerExtra = fc.dictionary(fc.constantFrom('newHash', 'address', 'note'), fc.string({ maxLength: 20 }), { maxKeys: 3 });

function genCase(key: fc.Arbitrary<string>, status: fc.Arbitrary<string | number>, jobExtra = genJobExtra, ledgerExtra = genLedgerExtra) {
  return fc.record({
    kind: fc.constantFrom<'fix' | 'onboard'>('fix', 'onboard'),
    key,
    by: fc.constantFrom<'app' | 'script'>('app', 'script'),
    endKey: key,
    status,
    startOffset: fc.integer({ min: 0, max: 3600 }),
    ranOffset: fc.integer({ min: 1, max: 3000 }),
    nowOffset: fc.integer({ min: 0, max: 600 }),
    jobExtra,
    ledgerExtra,
  });
}

describe('Property 10: the Lease and the End_Line hold only their declared keys', () => {
  // Feature: crew-fixes-2, Property 10: Stored records hold only their declared fields
  // **Validates: Requirements 3.4**
  it('holds five keys in every Lease and every End_Line written from generated inputs', () => {
    const seed = Date.now();
    const cases = fc.sample(genCase(fc.string({ maxLength: 24 }), fc.oneof(fc.string({ maxLength: 12 }), fc.integer())), { numRuns: 100, seed });
    const results = runDriver(cases, 'keys');
    results.forEach((r, i) => {
      expect(r.leaseExit, `seed ${seed} case ${i}`).toBe(0);
      expect(sortedKeys(JSON.parse(r.lease!)), `seed ${seed} case ${i}`).toEqual(LEASE_KEYS);
      expect(r.ends, `seed ${seed} case ${i}`).toHaveLength(1);
      expect(sortedKeys(JSON.parse(r.ends[0]!)), `seed ${seed} case ${i}`).toEqual(END_KEYS);
    });
  }, PROCESS_TEST_TIMEOUT);

  // **Validates: Requirements 3.4**
  it('holds the same five keys when lease.py is run as a command from another folder', () => {
    const stateDir = join(work, 'cli-state');
    mkdirSync(stateDir);
    const result = spawnSync(pythonCommand(), ['-I', '-B', join(ROOT, 'backend', 'lease.py'), 'write', 'fix', KEY, 'app', '--state-dir', stateDir], {
      cwd: work,
      encoding: 'utf8',
    });
    expect(result.status).toBe(0);
    expect(sortedKeys(JSON.parse(readFileSync(join(stateDir, 'agent.lease'), 'utf8')))).toEqual(LEASE_KEYS);
  }, PROCESS_TEST_TIMEOUT);
});

// Marker strings shaped like private data. Each carries random letters, so a match can only be a leak.
const genAddress = fc
  .tuple(fc.integer({ min: 10, max: 99_999 }), fc.stringMatching(/^[A-Z][a-z]{3,9}$/), fc.constantFrom('St', 'Ave', 'Rd', 'Blvd', 'Dr'))
  .map(([n, street, suffix]) => `${n} ${street} ${suffix}`);
const genCoordinate = fc
  .tuple(fc.integer({ min: 0, max: 89 }), fc.integer({ min: 10_000, max: 99_999 }), fc.integer({ min: 0, max: 179 }), fc.integer({ min: 10_000, max: 99_999 }))
  .map(([a, b, c, d]) => `${a}.${b},-${c}.${d}`);
const genRawValue = fc.stringMatching(/^[A-Z]{6,10}$/).map((w) => `LSL ${w} GOOSENECK`);
const genConnection = fc
  .tuple(fc.stringMatching(/^[a-z]{4,8}$/), fc.stringMatching(/^[A-Za-z0-9]{8,12}$/), fc.stringMatching(/^[a-z]{4,8}$/))
  .map(([user, password, host]) => `postgres://${user}:${password}@${host}.internal:5432/aavi`);
const genMarker = fc.oneof(genAddress, genCoordinate, genRawValue, genConnection);
const genMarkers = fc.array(genMarker, { minLength: 4, maxLength: 4 });

const SHAPES = [
  /\b\d{2,5} [A-Z][a-z]+ (St|Ave|Rd|Blvd|Dr)\b/,
  /-?\d{1,3}\.\d{4,}\s*,\s*-?\d{1,3}\.\d{4,}/,
  /[a-z][a-z0-9+.-]*:\/\/[^\s"]*@/i,
];

function expectClean(text: string, markers: readonly string[], where: string): void {
  for (const marker of markers) expect(text.includes(marker), `${where} holds ${marker}`).toBe(false);
  for (const shape of SHAPES) expect(shape.test(text), `${where} matches ${String(shape)}`).toBe(false);
}

describe('Property 41: no output holds address-shaped or connection-string-shaped data', () => {
  const KEYS = SOURCE_KEYS.slice(0, 2);

  // Feature: crew-fixes-2, Property 41: No output ever contains address-shaped or connection-string-shaped data
  // **Validates: Requirements 17.3, 17.4**
  it('keeps every marker out of the printed lines and the Count_Drop_Flag', async () => {
    await fc.assert(
      fc.asyncProperty(genMarkers, fc.boolean(), async (markers, failSecond) => {
        const [m0, m1, m2, m3] = markers as [string, string, string, string];
        const extra = { address: m0, lat: m1, city: m2, connection: m3, rawCounts: { [m0]: 3, [m2]: 4 } };
        const fake = makeFakeFiles({ prior: censusText(KEYS.map((k) => censusResult(k, OLD_DAY, 100, 100))) });
        const lines: string[] = [];
        const registry = makeFakeRegistry(KEYS.map((k) => ({ key: k, name: k, publisherPage: 'https://example.test/' })));
        const fields = [{ name: 'material', type: 'esriFieldTypeString', alias: m0, codes: [{ code: m2, label: m0 }] }];
        const deps: Deps = {
          ...makeDeps({
            census: async (spec: SourceSpec) => {
              if (failSecond && spec.key === KEYS[1]) throw Object.assign(new Error(m3), { kind: 'feed-error', url: m3 });
              return censusResult(spec.key, NEW_DAY, 10, 10, extra);
            },
            registry,
            appFolder: 'app',
            out: (l) => void lines.push(l),
            files: fake.files,
          }),
          queryFieldList: makeFieldListDouble(Object.fromEntries(KEYS.map((k) => [k, { kind: 'fields', fields: fields as unknown as FieldInfo[] }])))
            .queryFieldList,
          countDrops: (days) =>
            days.length < 2
              ? []
              : ([
                  { day: NEW_DAY, baseDay: OLD_DAY, where: m0, fell: [{ count: 'lead', before: 100, after: 10, raw: m2, at: m1 }] },
                ] as unknown as CountDrop[]),
        };
        await run(deps);
        expectClean(lines.join('\n'), markers, 'output');
        const flagsText = (await fake.files.read(FLAGS_PATH))!;
        const flags = JSON.parse(flagsText) as Record<string, { kind: string }>;
        expect(Object.values(flags).every((f) => f.kind === 'count-drop')).toBe(true);
        expect(Object.keys(flags).length).toBe(failSecond ? 1 : 2);
        expectClean(flagsText, markers, 'flags.json');
      }),
      RUNS,
    );
  }, PROCESS_TEST_TIMEOUT);

  // Feature: crew-fixes-2, Property 41: No output ever contains address-shaped or connection-string-shaped data
  // **Validates: Requirements 17.4**
  it('keeps every marker out of the Lease and the End_Line', () => {
    const seed = Date.now();
    const withMarkers = genMarkers.chain(([m0, m1, m2, m3]) =>
      fc.tuple(
        fc.constant([m0!, m1!, m2!, m3!]),
        genCase(
          fc.constantFrom(...SOURCE_KEYS),
          fc.constantFrom('ok', 'error', 'timeout', 'cancelled'),
          fc.constant({ description: m0!, last_output: m1!, note: m2! }),
          fc.constant({ newHash: m3!, address: m0!, note: m1! }),
        ),
      ),
    );
    const sampled = fc.sample(withMarkers, { numRuns: 100, seed });
    const results = runDriver(sampled.map(([, c]) => c), 'markers');
    results.forEach((r, i) => {
      const markers = sampled[i]![0];
      expect(r.lease, `seed ${seed} case ${i}`).not.toBeNull();
      expect(r.ends, `seed ${seed} case ${i}`).toHaveLength(1);
      expectClean(r.lease!, markers, `seed ${seed} case ${i} Lease`);
      expectClean(r.ends.join('\n'), markers, `seed ${seed} case ${i} End_Line`);
    });
  }, PROCESS_TEST_TIMEOUT);
});
