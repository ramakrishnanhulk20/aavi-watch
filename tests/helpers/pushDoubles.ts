// Shared doubles for the census-push tests. Not a test file: it holds no test calls.
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';
import { specs } from '@aavi/sources';
import type { CensusDayRow, FieldsDayRow } from '@aavi/sources';

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

// The package refuses a stamp before this instant, so every built line starts here.
export const EARLIEST_MS = Date.parse('2026-11-17T00:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const FUTURE_SLACK_MS = 10 * 60 * 1000;

/** ISO stamp (Z) `dayOffset` UTC days after the earliest accepted day, at the given UTC time. */
export function stampAt(dayOffset: number, hour = 7, minute = 0, second = 0): string {
  return new Date(EARLIEST_MS + dayOffset * DAY_MS + ((hour * 60 + minute) * 60 + second) * 1000).toISOString();
}

/** Largest `dayOffset` whose 00:00 UTC stamp is not in the future for the package. Negative before the earliest day. */
export function lastUsableDayOffset(now = Date.now()): number {
  return Math.floor((now + FUTURE_SLACK_MS - EARLIEST_MS) / DAY_MS) - 1;
}

// ---------------------------------------------------------------------------
// Line builders (the shapes src/run.ts writes)
// ---------------------------------------------------------------------------

/** Source keys the package accepts, in registry order. */
export const SOURCE_KEYS: readonly string[] = [...specs.keys()];

export const CENSUS_FAILURE_KINDS = [
  'feed-error',
  'bad-json',
  'transport-limit',
  'bad-count',
  'no-version',
  'bad-spec',
  'too-many-groups',
] as const;

export type Counts = readonly [lead: number, grr: number, unknown: number, nonLead: number];

export interface CensusLineOptions {
  source?: string;
  takenAt?: string;
  version?: string;
  /** `null` leaves the key out. */
  basis?: 'city class' | 'combined sides' | null;
  counts?: Counts;
  /** Defaults to the sum of the counts. */
  total?: number;
  rawCounts?: Record<string, number>;
}

export function censusRecord(o: CensusLineOptions = {}): Record<string, unknown> {
  const c = o.counts ?? [1, 2, 3, 4];
  const record: Record<string, unknown> = {
    source: o.source ?? SOURCE_KEYS[0],
    takenAt: o.takenAt ?? stampAt(0),
    version: o.version ?? '0.10.0',
  };
  if (o.basis !== null) record.basis = o.basis ?? 'city class';
  record.total = o.total ?? c[0] + c[1] + c[2] + c[3];
  record.counts = {
    lead: c[0],
    'galvanized-requiring-replacement': c[1],
    unknown: c[2],
    'non-lead': c[3],
  };
  record.rawCounts = o.rawCounts ?? { Lead: c[0], Galvanized: c[1], 'Lead Status Unknown': c[2], 'Non-Lead': c[3] };
  return record;
}

export function censusLine(o: CensusLineOptions = {}): string {
  return JSON.stringify(censusRecord(o));
}

export function censusFailureLine(
  o: { source?: string; takenAt?: string; failure?: (typeof CENSUS_FAILURE_KINDS)[number] } = {},
): string {
  return JSON.stringify({
    source: o.source ?? SOURCE_KEYS[0],
    takenAt: o.takenAt ?? stampAt(0),
    failure: o.failure ?? 'feed-error',
  });
}

export interface FieldsLineOptions {
  source?: string;
  takenAt?: string;
  fields?: ReadonlyArray<{ name: string; type: string }>;
}

export function fieldsRecord(o: FieldsLineOptions = {}): Record<string, unknown> {
  const fields = [...(o.fields ?? [{ name: 'a', type: 'esriFieldTypeString' }, { name: 'b', type: 'esriFieldTypeInteger' }])]
    .map((f) => ({ name: f.name, type: f.type }))
    .sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
  const hash = createHash('sha256').update(JSON.stringify(fields)).digest('hex');
  return { source: o.source ?? SOURCE_KEYS[0], takenAt: o.takenAt ?? stampAt(0), fields, hash };
}

export function fieldsLine(o: FieldsLineOptions = {}): string {
  return JSON.stringify(fieldsRecord(o));
}

export function fieldFailureLine(o: { source?: string; takenAt?: string } = {}): string {
  return JSON.stringify({
    source: o.source ?? SOURCE_KEYS[0],
    takenAt: o.takenAt ?? stampAt(0),
    failure: 'field-list-failed',
  });
}

/** Lines joined as a file body. `finalNewline: false` leaves the last line unterminated. */
export function jsonl(lines: readonly string[], finalNewline = true): string {
  if (lines.length === 0) return '';
  return lines.join('\n') + (finalNewline ? '\n' : '');
}

// ---------------------------------------------------------------------------
// Break functions. Each takes a built line and returns a line the parsers refuse.
// ---------------------------------------------------------------------------

function edit(line: string, change: (bag: Record<string, unknown>) => void): string {
  const bag = JSON.parse(line) as Record<string, unknown>;
  change(bag);
  return JSON.stringify(bag);
}

/** Cuts the line in half, so the JSON no longer parses. */
export function breakJson(line: string): string {
  return line.slice(0, Math.max(1, Math.floor(line.length / 2)));
}

export function dropField(line: string, key: string): string {
  return edit(line, (bag) => {
    delete bag[key];
  });
}

function setCount(line: string, value: number): string {
  return edit(line, (bag) => {
    (bag.counts as Record<string, number>).lead = value;
  });
}

export const negativeCount = (line: string): string => setCount(line, -1);
export const fractionalCount = (line: string): string => setCount(line, 1.5);

/** Counts that no longer add up to the total. */
export function mismatchedTotal(line: string): string {
  return edit(line, (bag) => {
    bag.total = (bag.total as number) + 1;
  });
}

export function unknownSource(line: string): string {
  return edit(line, (bag) => {
    bag.source = 'nowhere';
  });
}

/** A stamp before the earliest accepted instant. */
export function beforeEarliest(line: string): string {
  return edit(line, (bag) => {
    bag.takenAt = '2026-11-16T23:59:59.000Z';
  });
}

/** A stamp an hour ahead of now. */
export function inFuture(line: string): string {
  return edit(line, (bag) => {
    bag.takenAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  });
}

/**
 * Pads a valid census or fields line to exactly `bytes` bytes without breaking a rule,
 * using a long key in `rawCounts` or a long first field name. Returns the line unchanged
 * if it is already longer.
 */
export function padToBytes(line: string, bytes: number): string {
  const put = (fill: string): string => {
    const bag = JSON.parse(line) as Record<string, unknown>;
    const fields = bag.fields as Array<{ name: string }> | undefined;
    if (fields) fields[0].name = fill;
    else (bag.rawCounts as Record<string, number>)[fill] = 0;
    return JSON.stringify(bag);
  };
  const base = Buffer.byteLength(put('x'), 'utf8');
  if (base >= bytes) return line;
  return put('x'.repeat(1 + bytes - base));
}

/** One byte over the 65,536 byte line cap. */
export const enlarge = (line: string): string => padToBytes(line, 65_537);

// ---------------------------------------------------------------------------
// Fake database
// ---------------------------------------------------------------------------

/** Same shape as DbClient in src/push/store.ts. */
export interface FakeDbClient {
  query(text: string, values: unknown[]): Promise<{ rowCount: number | null; rows: unknown[] }>;
  on(event: 'error', listener: () => void): void;
  end(): Promise<void>;
}

export interface Recorded {
  text: string;
  values: unknown[];
}

export interface FakeDbOptions {
  /** Throws an error whose message, stack and `detail` hold this string. */
  throwWith?: string;
  /** Which statements throw. Default `any`. */
  throwOn?: 'any' | 'insert' | 'select';
  /** An INSERT holding a row of one of these sources throws a `pg`-style error with this SQLSTATE code. The message holds `failMessage`. */
  failSources?: Record<string, string>;
  failMessage?: string;
  /** After an INSERT, forgets the rows it stored for which this returns true. `true` drops all of them. */
  dropAfterInsert?: boolean | ((row: Record<string, unknown>) => boolean);
  /** Changes each stored row on its way out of a SELECT. */
  alterStored?: (row: Record<string, unknown>) => Record<string, unknown>;
}

export interface FakeDb extends FakeDbClient {
  queries: Recorded[];
  inserts(): Recorded[];
  selects(): Recorded[];
  /** Stored rows of a table, keyed by `source|day`, as column-name objects the way `pg` returns them. */
  stored(table: string): Map<string, Record<string, unknown>>;
  /** Puts a row in a table before the run. */
  seed(def: { name: string; columns: readonly string[] }, values: readonly unknown[]): void;
  errorListeners: Array<() => void>;
  endCalls: number;
}

const INSERT_RE = /^INSERT INTO (\w+) \(([^)]*)\) VALUES /;
const LATER_RE = /^SELECT 1 FROM (\w+) WHERE source = \$1 AND day::text = \$2 AND status = 'ok' AND taken_at > \$3 LIMIT 1$/;
const SELECT_RE = /^SELECT (.+?) FROM (\w+) /s;

function asStored(columns: readonly string[], values: readonly unknown[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  columns.forEach((c, i) => {
    const v = values[i];
    // pg returns a timestamptz as a Date and a bigint-free count as a number.
    out[c] = c === 'taken_at' && typeof v === 'string' ? new Date(v) : v === undefined ? null : v;
  });
  return out;
}

export function fakeDb(options: FakeDbOptions = {}): FakeDb {
  const queries: Recorded[] = [];
  const tables = new Map<string, Map<string, Record<string, unknown>>>();
  const table = (name: string): Map<string, Record<string, unknown>> => {
    let t = tables.get(name);
    if (!t) tables.set(name, (t = new Map()));
    return t;
  };
  const keyOf = (row: Record<string, unknown>): string => `${String(row.source)}|${String(row.day)}`;
  const mayThrow = (kind: 'insert' | 'select'): void => {
    if (options.throwWith === undefined) return;
    if ((options.throwOn ?? 'any') !== 'any' && options.throwOn !== kind) return;
    const error = new Error(`db failed ${options.throwWith}`) as Error & { detail?: string };
    error.detail = options.throwWith;
    throw error;
  };

  const db: FakeDb = {
    queries,
    errorListeners: [],
    endCalls: 0,
    inserts: () => queries.filter((q) => q.text.startsWith('INSERT')),
    selects: () => queries.filter((q) => q.text.startsWith('SELECT')),
    stored: (name) => table(name),
    seed(def, values) {
      const row = asStored(def.columns, values);
      table(def.name).set(keyOf(row), row);
    },
    on(_event, listener) {
      db.errorListeners.push(listener);
    },
    async end() {
      db.endCalls += 1;
    },
    async query(text, values) {
      queries.push({ text, values: [...values] });
      const insert = INSERT_RE.exec(text);
      if (insert) {
        mayThrow('insert');
        const columns = insert[2].split(',').map((c) => c.trim());
        if (options.failSources) {
          for (let at = 0; at + columns.length <= values.length; at += columns.length) {
            const state = options.failSources[String(asStored(columns, values.slice(at, at + columns.length)).source)];
            if (state !== undefined) {
              const error = new Error(`insert refused ${options.failMessage ?? ''}`) as Error & { code?: string; detail?: string };
              error.code = state;
              error.detail = options.failMessage;
              throw error;
            }
          }
        }
        const t = table(insert[1]);
        let added = 0;
        const addedKeys: string[] = [];
        for (let at = 0; at + columns.length <= values.length; at += columns.length) {
          const row = asStored(columns, values.slice(at, at + columns.length));
          const key = keyOf(row);
          if (t.has(key)) continue;
          t.set(key, row);
          addedKeys.push(key);
          added += 1;
        }
        const drop = options.dropAfterInsert;
        if (drop) {
          for (const key of addedKeys) {
            const row = t.get(key) as Record<string, unknown>;
            if (drop === true || drop(row)) t.delete(key);
          }
        }
        return { rowCount: added, rows: [] };
      }
      const later = LATER_RE.exec(text);
      if (later) {
        mayThrow('select');
        const row = table(later[1]).get(`${String(values[0])}|${String(values[1])}`);
        const found =
          row !== undefined &&
          row.status === 'ok' &&
          row.taken_at instanceof Date &&
          row.taken_at.getTime() > Date.parse(String(values[2]));
        return { rowCount: found ? 1 : 0, rows: found ? [{ '?column?': 1 }] : [] };
      }
      const select = SELECT_RE.exec(text);
      if (select) {
        mayThrow('select');
        const columns = select[1].split(',').map((c) => c.trim());
        const t = table(select[2]);
        const sources = values[0] as string[];
        const days = values[1] as string[];
        const rows: unknown[] = [];
        sources.forEach((source, i) => {
          const row = t.get(`${source}|${days[i]}`);
          if (!row) return;
          const picked: Record<string, unknown> = {};
          for (const c of columns) {
            const name = c.replace(/^day::text AS day$/, 'day');
            picked[name] = row[name];
          }
          rows.push(options.alterStored ? options.alterStored(picked) : picked);
        });
        return { rowCount: rows.length, rows };
      }
      throw new Error('fake db: unexpected statement');
    },
  };
  return db;
}

/** The values `rowValues` gives for a parsed row, as a column-name object like a `pg` row. */
export function storedFrom(def: { columns: readonly string[] }, values: readonly unknown[]): Record<string, unknown> {
  return asStored(def.columns, values);
}

// ---------------------------------------------------------------------------
// runWith
// ---------------------------------------------------------------------------

type FileBody = string | Uint8Array | null | undefined;

export interface PushFiles {
  census?: FileBody;
  fields?: FileBody;
}

export interface RunContext {
  dir: string;
  dataDir: string;
  credDir: string;
  ownerUid: number;
}

export interface RunOptions {
  db?: FakeDb;
  /** Replaces the whole argument list. */
  argv?: string[] | ((ctx: RunContext) => string[]);
  /** Owner uid in the default argv. Defaults to the uid of the temporary folder. */
  ownerUid?: number;
  /** Text of the credential file. `null` writes none. */
  credential?: string | null;
  /** Replaces the whole environment. */
  env?: Record<string, string | undefined> | ((ctx: RunContext) => Record<string, string | undefined>);
  /** Runs after the two files are written and before the push, for links, FIFOs and extra folders. */
  setup?: (ctx: RunContext) => Promise<void> | void;
  /** Makes `connect` reject with an error holding this string. */
  connectFails?: string;
}

export interface RunResult {
  code: number;
  /** Every line given to `out`. */
  out: string[];
  /** Everything written to process.stdout and process.stderr during the run. */
  stdout: string[];
  stderr: string[];
  db: FakeDb;
  /** Configs passed to `connect`, in call order. */
  configs: unknown[];
  ctx: RunContext;
}

export const DEFAULT_CREDENTIAL = 'postgres://writer:SECRET-PW-9f3a@db.example.test:5432/aavi?sslmode=disable';

interface PushDeps {
  argv: string[];
  env: Record<string, string | undefined>;
  out: (line: string) => void;
  connect: (config: unknown) => Promise<FakeDbClient>;
}
type RunPush = (deps: PushDeps) => Promise<number>;

// A variable specifier keeps tsc from needing src/push/push.ts at compile time.
async function loadRunPush(): Promise<RunPush> {
  const specifier = '../../src/push/push.js';
  const mod = (await import(/* @vite-ignore */ specifier)) as { runPush: RunPush };
  return mod.runPush;
}

async function put(path: string, body: FileBody): Promise<void> {
  if (body === null || body === undefined) return;
  await writeFile(path, body);
}

/**
 * Writes the files into a fresh temporary folder, runs `runPush` with a fake `connect`,
 * and removes the folder. `process.stdout.write` and `process.stderr.write` are captured
 * so the caller can check that nothing escaped through them.
 */
export async function runWith(files: PushFiles, options: RunOptions = {}): Promise<RunResult> {
  const runPush = await loadRunPush();
  const dir = await mkdtemp(join(tmpdir(), 'census-push-'));
  const dataDir = join(dir, 'data');
  const credDir = join(dir, 'cred');
  const stdout: string[] = [];
  const stderr: string[] = [];
  const out: string[] = [];
  const configs: unknown[] = [];
  const db = options.db ?? fakeDb();
  const capture = (sink: string[]) =>
    ((chunk: unknown) => {
      sink.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString('utf8'));
      return true;
    }) as typeof process.stdout.write;
  const outSpy = vi.spyOn(process.stdout, 'write').mockImplementation(capture(stdout));
  const errSpy = vi.spyOn(process.stderr, 'write').mockImplementation(capture(stderr));
  try {
    await mkdir(dataDir, { recursive: true });
    await mkdir(credDir, { recursive: true });
    const ownerUid = options.ownerUid ?? (await stat(dataDir)).uid;
    const ctx: RunContext = { dir, dataDir, credDir, ownerUid };
    await put(join(dataDir, 'census.jsonl'), files.census);
    await put(join(dataDir, 'fields.jsonl'), files.fields);
    const credential = options.credential === undefined ? DEFAULT_CREDENTIAL : options.credential;
    if (credential !== null) await writeFile(join(credDir, 'db-url'), credential + '\n');
    await options.setup?.(ctx);
    const argv =
      typeof options.argv === 'function'
        ? options.argv(ctx)
        : (options.argv ?? ['--data', dataDir, '--owner-uid', String(ownerUid)]);
    const env =
      typeof options.env === 'function'
        ? options.env(ctx)
        : (options.env ?? { CREDENTIALS_DIRECTORY: credDir });
    const code = await runPush({
      argv,
      env,
      out: (line) => {
        out.push(line);
      },
      connect: async (config) => {
        configs.push(config);
        if (options.connectFails !== undefined) throw new Error(`connect failed ${options.connectFails}`);
        return db;
      },
    });
    return { code, out, stdout, stderr, db, configs, ctx };
  } finally {
    outSpy.mockRestore();
    errSpy.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
}

/** Parsed-row types, re-exported so tests need not import the package for them. */
export type { CensusDayRow, FieldsDayRow };
