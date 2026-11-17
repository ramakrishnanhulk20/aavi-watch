// Shared test doubles and generators. Not a test file: it holds no test calls.
import fc from 'fast-check';
import { census as realCensus } from '@aavi/sources';
import type { SourceSpec } from '@aavi/sources';
import type { CensusResult, Deps, Files, Sources } from '../../src/run.js';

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
  /** Number of file seam calls recorded so far (append-returned is not a call). */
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

  const files: Files = {
    async makeDataFolder(dir) {
      events.push({ type: 'file', call: 'makeDataFolder', dir });
      if (fail === 'makeDataFolder') throw new Error('disk: makeDataFolder');
    },
    async size(path) {
      events.push({ type: 'file', call: 'size', path });
      if (fail === 'size') throw new Error('disk: size');
      return state.exists ? state.content.length : null;
    },
    async append(path, text) {
      events.push({ type: 'file', call: 'append', path, text });
      const bytes = Buffer.from(text, 'utf8');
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
      if (options.failRollback) throw new Error('disk: truncate');
      state.content = state.content.subarray(0, size);
    },
    async remove(path) {
      events.push({ type: 'file', call: 'remove', path });
      if (options.failRollback) throw new Error('disk: remove');
      state.exists = false;
      state.content = Buffer.alloc(0);
    },
  };

  return {
    files,
    state,
    events,
    fileCalls: () =>
      events.filter((e) => e.type === 'file' && e.call !== 'append-returned').length,
  };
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

export const STUB_SPEC = { key: 'stub-spec' } as const;

/** Loader that throws synchronously or rejects, with the given failure. */
export function failingLoader(failure: unknown, mode: 'throw' | 'reject' = 'reject'): Deps['loadSources'] {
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
export function stubLoader(stub: StubCensus, detroitSpec: unknown = STUB_SPEC): Deps['loadSources'] {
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
    census: (spec) => realCensus(spec as SourceSpec, { fetch: transport.fetch }),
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
