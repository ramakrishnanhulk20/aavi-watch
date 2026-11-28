// Shared test doubles and generators. Not a test file: it holds no test calls.
import fc from 'fast-check';
import { census as realCensus } from '@aavi/sources';
import type { FieldInfo, FieldListOutcome, SourceSpec } from '@aavi/sources';
import type { CensusResult, Deps, Files } from '../../src/run.js';

/** What the old loader resolved to. Kept so the stub helpers below keep their names. */
export interface Sources {
  census: Deps['census'];
  detroitSpec: SourceSpec;
}
export type Loader = () => Promise<Sources>;

// ---------------------------------------------------------------------------
// Events, in-memory file seam and out double
// ---------------------------------------------------------------------------

export type Event =
  | { type: 'file'; call: 'makeDataFolder'; dir: string }
  | { type: 'file'; call: 'size'; path: string }
  | { type: 'file'; call: 'append'; path: string; text: string }
  | { type: 'file'; call: 'append-returned'; path: string; bytes: number }
  | { type: 'file'; call: 'truncate'; path: string; size: number }
  | { type: 'file'; call: 'remove'; path: string }
  | { type: 'out'; line: string };

export type FailStep =
  | 'makeDataFolder'
  | 'size'
  | 'append-before-write'
  | 'append-after-partial-write'
  | 'append-short';

export const FAIL_STEPS: readonly FailStep[] = [
  'makeDataFolder',
  'size',
  'append-before-write',
  'append-after-partial-write',
  'append-short',
];

export interface FileState {
  exists: boolean;
  content: Buffer;
}

export interface FakeFiles {
  files: Files;
  state: FileState;
  events: Event[];
  /** Number of calls on census.jsonl so far (append-returned and makeDataFolder are not counted). */
  fileCalls(): number;
}

export interface FakeFilesOptions {
  /** Prior log text, or null when the log does not exist. */
  prior?: string | null;
  fail?: FailStep;
  /** When true, truncate and remove throw (after recording the call). */
  failRollback?: boolean;
  events?: Event[];
}

export function makeFakeFiles(options: FakeFilesOptions = {}): FakeFiles {
  const events = options.events ?? [];
  const prior = options.prior ?? null;
  const state: FileState = {
    exists: prior !== null,
    content: Buffer.from(prior ?? '', 'utf8'),
  };
  const fail = options.fail;

  // Only census.jsonl is the file under test: faults and `state` apply to it.
  // Any other path (sources.json, fields.jsonl, flags.json) is a plain in-memory file.
  const others = new Map<string, Buffer>();
  const files: Files = {
    async makeDataFolder(dir) {
      events.push({ type: 'file', call: 'makeDataFolder', dir });
      if (fail === 'makeDataFolder') throw new Error('disk: makeDataFolder');
    },
    async size(path) {
      events.push({ type: 'file', call: 'size', path });
      if (!isCensusPath(path)) return others.get(path)?.length ?? null;
      if (fail === 'size') throw new Error('disk: size');
      return state.exists ? state.content.length : null;
    },
    async append(path, text) {
      events.push({ type: 'file', call: 'append', path, text });
      const bytes = Buffer.from(text, 'utf8');
      if (!isCensusPath(path)) {
        others.set(path, Buffer.concat([others.get(path) ?? Buffer.alloc(0), bytes]));
        events.push({ type: 'file', call: 'append-returned', path, bytes: bytes.length });
        return bytes.length;
      }
      if (fail === 'append-before-write') throw new Error('disk: append');
      if (fail === 'append-after-partial-write' || fail === 'append-short') {
        // Half the bytes reach the disk, like a real partial write.
        const part = bytes.subarray(0, Math.floor(bytes.length / 2));
        state.exists = true;
        state.content = Buffer.concat([state.content, part]);
        if (fail === 'append-after-partial-write') throw new Error('disk: partial append');
        events.push({ type: 'file', call: 'append-returned', path, bytes: part.length });
        return part.length;
      }
      state.exists = true;
      state.content = Buffer.concat([state.content, bytes]);
      events.push({ type: 'file', call: 'append-returned', path, bytes: bytes.length });
      return bytes.length;
    },
    async truncate(path, size) {
      events.push({ type: 'file', call: 'truncate', path, size });
      if (!isCensusPath(path)) {
        others.set(path, (others.get(path) ?? Buffer.alloc(0)).subarray(0, size));
        return;
      }
      if (options.failRollback) throw new Error('disk: truncate');
      state.content = state.content.subarray(0, size);
    },
    async remove(path) {
      events.push({ type: 'file', call: 'remove', path });
      if (!isCensusPath(path)) {
        others.delete(path);
        return;
      }
      if (options.failRollback) throw new Error('disk: remove');
      state.exists = false;
      state.content = Buffer.alloc(0);
    },
    async read(path) {
      if (!isCensusPath(path)) return others.has(path) ? (others.get(path) as Buffer).toString('utf8') : null;
      return state.exists ? state.content.toString('utf8') : null;
    },
    async write(path, text) {
      if (!isCensusPath(path)) {
        others.set(path, Buffer.from(text, 'utf8'));
        return;
      }
      state.exists = true;
      state.content = Buffer.from(text, 'utf8');
    },
  };

  return {
    files,
    state,
    events,
    fileCalls: () =>
      events.filter(
        (e) => e.type === 'file' && e.call !== 'append-returned' && e.call !== 'makeDataFolder' && isCensusPath(e.path),
      ).length,
  };
}

const isCensusPath = (path: string): boolean => /census\.jsonl$/.test(path);

/** Events with the file calls on every file but census.jsonl removed. */
export function censusEvents(events: readonly Event[]): Event[] {
  return events.filter((e) => e.type === 'out' || (e.call !== 'makeDataFolder' && isCensusPath(e.path)));
}

/** `out` double: pushes each line to the shared event list. */
export function makeOut(events: Event[]): (line: string) => void {
  return (line) => {
    events.push({ type: 'out', line });
  };
}

export function outLines(events: readonly Event[]): string[] {
  const lines: string[] = [];
  for (const e of events) if (e.type === 'out') lines.push(e.line);
  return lines;
}

// ---------------------------------------------------------------------------
// Loader doubles
// ---------------------------------------------------------------------------

export const STUB_SPEC = { key: 'stub-spec', name: 'Stub', publisherPage: 'https://example.test/' } as unknown as SourceSpec;

/** Loader that throws synchronously or rejects, with the given failure. */
export function failingLoader(failure: unknown, mode: 'throw' | 'reject' = 'reject'): Loader {
  if (mode === 'throw') {
    return () => {
      throw failure;
    };
  }
  return () => Promise.reject(failure);
}

export interface StubCensus {
  census: Sources['census'];
  calls: unknown[];
}

/** Stub census that records its spec arguments and resolves with `result`, or rejects with `failure`. */
export function makeStubCensus(outcome: { result: CensusResult } | { failure: unknown }): StubCensus {
  const calls: unknown[] = [];
  return {
    calls,
    census: (spec) => {
      calls.push(spec);
      return 'result' in outcome ? Promise.resolve(outcome.result) : Promise.reject(outcome.failure);
    },
  };
}

/** Loader resolving to `{ census, detroitSpec }` with a stub census. */
export function stubLoader(stub: StubCensus, detroitSpec: SourceSpec = STUB_SPEC): Loader {
  return () => Promise.resolve({ census: stub.census, detroitSpec });
}

// ---------------------------------------------------------------------------
// Fake_Transport
// ---------------------------------------------------------------------------

export const CLASS_KEYS = ['Lead', 'Galvanized', 'Lead Status Unknown', 'Non-Lead'] as const;

export interface FakeTransport {
  fetch: typeof fetch;
  /** Number of calls made, answered or not. */
  calls: () => number;
  /** URLs of every call, in order. */
  urls: string[];
  /** URLs the fake refused to answer. */
  unexpected: string[];
}

const STATS_MARK = 'groupByFieldsForStatistics=FEDERALCLASSIFICATION';

/** Fake_Transport for `census`' `deps.fetch`. Counts for Lead, Galvanized, Lead Status Unknown, Non-Lead. */
export function makeFakeTransport(
  counts: readonly [number, number, number, number] = [1, 2, 3, 4],
): FakeTransport {
  const urls: string[] = [];
  const unexpected: string[] = [];
  const fakeFetch = (async (input: Parameters<typeof fetch>[0]): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    urls.push(url);
    if (!url.includes(STATS_MARK)) {
      unexpected.push(url);
      throw new Error(`Fake_Transport: unexpected URL ${url}`);
    }
    const body = JSON.stringify({
      features: CLASS_KEYS.map((key, i) => ({
        attributes: { FEDERALCLASSIFICATION: key, n: counts[i] },
      })),
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { fetch: fakeFetch, calls: () => urls.length, urls, unexpected };
}

/** Loader resolving to the real census from @aavi/sources, wired to the Fake_Transport. */
export async function realCensusLoader(transport: FakeTransport): Promise<Sources> {
  const sources = await import('@aavi/sources');
  return {
    census: (spec) => realCensus(spec, { fetch: transport.fetch }),
    detroitSpec: sources.detroitSpec,
  };
}

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

const count = fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER });

export const genResult: fc.Arbitrary<CensusResult> = fc.record({
  source: fc.constant('detroit'),
  takenAt: fc
    .date({ min: new Date('2020-01-01T00:00:00.000Z'), max: new Date('2100-01-01T00:00:00.000Z'), noInvalidDate: true })
    .map((d) => d.toISOString()),
  version: fc.string({ minLength: 1, maxLength: 12 }),
  total: count,
  counts: fc.record({
    lead: count,
    'galvanized-requiring-replacement': count,
    unknown: count,
    'non-lead': count,
  }),
  rawCounts: fc
    .dictionary(
      fc.string({ maxLength: 8 }).filter((k) => k !== '__proto__'),
      count,
    ),
});

/** null (no file) or zero or more complete lines, including multi-byte characters. */
export const genPriorLog: fc.Arbitrary<string | null> = fc.oneof(
  fc.constant(null),
  fc
    .array(fc.string({ maxLength: 20, unit: 'grapheme' }).map((s) => s.replace(/[\r\n]/g, ' ')), { maxLength: 5 })
    .map((lines) => lines.map((l) => `${l}\n`).join('')),
);

export const KINDS = ['feed-error', 'bad-json', 'transport-limit', 'bad-count', 'no-version', 'bad-spec'] as const;

export interface GenFailure {
  thrown: unknown;
  /** Marker strings that must never appear in any output. */
  markers: string[];
  /** The one exact Error_Line the run must print for this failure. */
  expectedLine: string;
}

const marker = fc.string({ minLength: 1, maxLength: 12 }).map((s) => `MARKER<${s}>`);

const isKind = (s: string): boolean => (KINDS as readonly string[]).includes(s);

export const genFailure: fc.Arbitrary<GenFailure> = fc.oneof(
  // Recognised kind, with marker strings in message, stack and url.
  fc
    .tuple(fc.constantFrom(...KINDS), marker, marker, marker)
    .map(([kind, message, stack, url]) => ({
      thrown: { kind, message, stack, url },
      markers: [message, stack, url],
      expectedLine: `error: ${kind}`,
    })),
  // A string kind that is not one of the six, also carrying markers.
  fc
    .tuple(
      fc.string({ maxLength: 20 }).filter((s) => !isKind(s)),
      marker,
      marker,
      marker,
    )
    .map(([kind, message, stack, url]) => ({
      thrown: { kind, message, stack, url },
      markers: [kind, message, stack, url].filter((m) => m.length > 0),
      expectedLine: 'error: unexpected',
    })),
  // A kind that is not a string.
  fc
    .tuple(fc.oneof(fc.integer(), fc.boolean(), fc.constant(null), fc.constant(undefined), fc.constant({})), marker, marker, marker)
    .map(([kind, message, stack, url]) => ({
      thrown: { kind, message, stack, url },
      markers: [message, stack, url],
      expectedLine: 'error: unexpected',
    })),
  // A plain Error.
  fc.tuple(marker, marker).map(([message, url]) => {
    const e = new Error(`${message} ${url}`);
    return { thrown: e, markers: [message, url], expectedLine: 'error: unexpected' };
  }),
  // Thrown non-Error values.
  fc
    .oneof(marker, fc.integer(), fc.constant(null), fc.constant(undefined))
    .map((v) => ({
      thrown: v,
      markers: typeof v === 'string' ? [v] : [],
      expectedLine: 'error: unexpected',
    })),
);

// ---------------------------------------------------------------------------
// Registry, field list and data folder doubles
// ---------------------------------------------------------------------------

/** What a scripted source does when its field list is asked for. */
export type FieldScript =
  | { kind: 'fields'; fields: FieldInfo[] }
  | { kind: 'failed'; reason: Extract<FieldListOutcome, { kind: 'failed' }>['reason'] }
  | { kind: 'thrown'; error: unknown };

export interface FakeRegistryEntry {
  key: string;
  name: string;
  publisherPage: string;
  /** Scripted field list behaviour for this key. Read by `scriptsOf`. */
  outcome?: FieldScript;
}

/**
 * Registry keyed by source key. Only name, publisherPage and key are filled in,
 * which is all the code under test reads from a spec.
 */
export function makeFakeRegistry(entries: readonly FakeRegistryEntry[]): ReadonlyMap<string, SourceSpec> {
  const map = new Map<string, SourceSpec>();
  for (const e of entries) {
    map.set(e.key, { key: e.key, name: e.name, publisherPage: e.publisherPage } as SourceSpec);
  }
  return map;
}

/** The per-key scripts carried by registry entries, ready for `makeFieldListDouble`. */
export function scriptsOf(entries: readonly FakeRegistryEntry[]): Record<string, FieldScript> {
  const scripts: Record<string, FieldScript> = {};
  for (const e of entries) if (e.outcome) scripts[e.key] = e.outcome;
  return scripts;
}

export interface FieldListDouble {
  queryFieldList: (spec: SourceSpec, deps?: unknown) => Promise<FieldListOutcome>;
  /** Keys asked for, in call order. */
  calls: string[];
}

/** Fake `queryFieldList`. A key with no script resolves to a failed outcome with reason 'bad-shape'. */
export function makeFieldListDouble(outcomes: Readonly<Record<string, FieldScript>>): FieldListDouble {
  const calls: string[] = [];
  return {
    calls,
    queryFieldList: async (spec) => {
      calls.push(spec.key);
      const script = Object.hasOwn(outcomes, spec.key) ? outcomes[spec.key] : undefined;
      if (!script) return { kind: 'failed', reason: 'bad-shape' };
      if (script.kind === 'thrown') throw script.error;
      if (script.kind === 'failed') return { kind: 'failed', reason: script.reason };
      return { kind: 'fields', fields: script.fields.map((f) => ({ ...f })) };
    },
  };
}

export interface FakeDataDir {
  /** Path to content, for every file in the folder. */
  files: Map<string, string>;
  read(path: string): string | null;
  write(path: string, text: string): void;
  append(path: string, text: string): void;
  exists(path: string): boolean;
  /** Names of files directly under `dir`, sorted. */
  list(dir: string): string[];
  /** Parsed lines of a JSONL file, or an empty list when the file is missing. */
  jsonl(path: string): unknown[];
  /** Parsed JSON file, or null when the file is missing. */
  json(path: string): unknown;
}

/**
 * In-memory data folder: sources.json, census.jsonl, fields.jsonl, flags.json
 * and agent-runs/ are all plain entries keyed by relative path.
 */
export function makeFakeDataDir(initial: Readonly<Record<string, string>> = {}): FakeDataDir {
  const files = new Map<string, string>(Object.entries(initial));
  const read = (path: string): string | null => files.get(path) ?? null;
  return {
    files,
    read,
    write: (path, text) => {
      files.set(path, text);
    },
    append: (path, text) => {
      files.set(path, (files.get(path) ?? '') + text);
    },
    exists: (path) => files.has(path),
    list: (dir) => {
      const prefix = dir.endsWith('/') ? dir : `${dir}/`;
      const names: string[] = [];
      for (const path of files.keys()) {
        if (path.startsWith(prefix) && !path.slice(prefix.length).includes('/')) {
          names.push(path.slice(prefix.length));
        }
      }
      return names.sort();
    },
    jsonl: (path) => {
      const text = read(path);
      if (text === null) return [];
      return text
        .split('\n')
        .filter((l) => l.length > 0)
        .map((l) => JSON.parse(l) as unknown);
    },
    json: (path) => {
      const text = read(path);
      return text === null ? null : (JSON.parse(text) as unknown);
    },
  };
}

// ---------------------------------------------------------------------------
// Deps builder
// ---------------------------------------------------------------------------

export const KEY = 'detroit';

/** A one-key registry whose spec is a plain stand-in. */
export function oneKeyRegistry(spec?: SourceSpec): ReadonlyMap<string, SourceSpec> {
  if (spec) return new Map([[KEY, spec]]);
  return makeFakeRegistry([{ key: KEY, name: 'Detroit', publisherPage: 'https://example.test/detroit' }]);
}

/**
 * Deps for run() with a one-key registry. The field list always succeeds, so the
 * field stage adds lines to fields.jsonl and nothing to the output.
 */
export function makeDeps(parts: {
  census: Deps['census'];
  registry?: ReadonlyMap<string, SourceSpec>;
  appFolder: string;
  out: (line: string) => void;
  files: Files;
}): Deps {
  const registry = parts.registry ?? oneKeyRegistry();
  const scripts: Record<string, FieldScript> = {};
  for (const spec of registry.values()) {
    scripts[spec.key] = { kind: 'fields', fields: [{ name: 'a', type: 'esriFieldTypeString' } as FieldInfo] };
  }
  return {
    registry,
    census: parts.census,
    queryFieldList: makeFieldListDouble(scripts).queryFieldList,
    appFolder: parts.appFolder,
    out: parts.out,
    files: parts.files,
  };
}