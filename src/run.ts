import { mkdir, open, readFile, rename, rm, stat, truncate, writeFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fieldFingerprint, type SourceSpec } from '@aavi/sources';
import { diffFields, fieldLine, type Field, type FieldListOutcome } from './fields.js';
import { countDrop, setCountDropFlag, setFlag, type Counts } from './flags.js';
import { buildSourcesList, writeSourcesList } from './sourcesList.js';

export interface CensusResult {
  source: string;
  takenAt: string; // ISO 8601
  version: string;
  // Present on 0.9.0 results; optional so older shapes still type-check.
  basis?: string;
  total: number;
  counts: {
    lead: number;
    'galvanized-requiring-replacement': number;
    unknown: number;
    'non-lead': number;
  };
  rawCounts: Record<string, number>;
}

export interface Files {
  makeDataFolder(dir: string): Promise<void>;
  // Resolves to the size in bytes, or null when the file does not exist.
  size(path: string): Promise<number | null>;
  // One write. Resolves to the number of bytes written.
  append(path: string, text: string): Promise<number>;
  truncate(path: string, size: number): Promise<void>;
  remove(path: string): Promise<void>;
  // Resolves to the file's text, or null when the file does not exist.
  read(path: string): Promise<string | null>;
  // Replaces the whole file. Readers see the old or the new text, never a mix.
  write(path: string, text: string): Promise<void>;
}

export interface Deps {
  registry: ReadonlyMap<string, SourceSpec>;
  census(spec: SourceSpec, censusDeps?: unknown): Promise<CensusResult>;
  queryFieldList(spec: SourceSpec, fieldDeps?: unknown): Promise<FieldListOutcome>;
  appFolder: string;
  out(line: string): void;
  files: Files;
}

export function formatSummary(result: CensusResult): string {
  const c = result.counts;
  return (
    `${result.source} ${result.takenAt} total ${String(result.total)}` +
    ` lead ${String(c.lead)}` +
    ` grr ${String(c['galvanized-requiring-replacement'])}` +
    ` unknown ${String(c.unknown)}` +
    ` non-lead ${String(c['non-lead'])}`
  );
}

export function realFiles(): Files {
  return {
    async makeDataFolder(dir) {
      await mkdir(dir, { recursive: true });
    },
    async size(path) {
      try {
        return (await stat(path)).size;
      } catch (error) {
        if ((error as { code?: string }).code === 'ENOENT') return null;
        throw error;
      }
    },
    async append(path, text) {
      const handle = await open(path, 'a');
      try {
        const { bytesWritten } = await handle.write(text);
        return bytesWritten;
      } finally {
        await handle.close();
      }
    },
    async truncate(path, size) {
      await truncate(path, size);
    },
    async remove(path) {
      await rm(path, { force: true });
    },
    async read(path) {
      try {
        return await readFile(path, 'utf8');
      } catch (error) {
        if ((error as { code?: string }).code === 'ENOENT') return null;
        throw error;
      }
    },
    async write(path, text) {
      // Same folder, so the rename cannot cross a filesystem.
      const temp = `${path}.tmp-${randomUUID()}`;
      try {
        await writeFile(temp, text, 'utf8');
        await rename(temp, path);
      } catch (error) {
        await rm(temp, { force: true }).catch(() => undefined);
        throw error;
      }
    },
  };
}

export function appFolderFromUrl(metaUrl: string): string {
  return dirname(dirname(fileURLToPath(metaUrl)));
}


const KINDS = [
  'feed-error',
  'bad-json',
  'transport-limit',
  'bad-count',
  'no-version',
  'bad-spec',
  'too-many-groups',
] as const;

export type FailureKind = (typeof KINDS)[number];

export interface FailureLine {
  source: string;
  takenAt: string;
  failure: FailureKind | 'field-list-failed';
}

function kindOf(e: unknown): FailureKind | null {
  try {
    const kind = typeof e === 'object' && e !== null ? (e as { kind?: unknown }).kind : undefined;
    if (typeof kind === 'string' && (KINDS as readonly string[]).includes(kind)) return kind as FailureKind;
  } catch {
    // A getter that throws is treated like any other unknown failure.
  }
  return null;
}

export function errorLine(e: unknown): string {
  const kind = kindOf(e);
  return kind === null ? 'error: unexpected' : `error: ${kind}`;
}

export function registryOrder(registry: ReadonlyMap<string, SourceSpec>): string[] {
  return [...registry.keys()];
}

// Returns true when the line was appended in full. On any failure the log is
// rolled back to its prior state (best effort) and false is returned.
async function writeLine(files: Files, dataDir: string, logPath: string, line: string): Promise<boolean> {
  let before: number | null | undefined;
  try {
    await files.makeDataFolder(dataDir);
    before = await files.size(logPath);
    const written = await files.append(logPath, line);
    if (written !== Buffer.byteLength(line, 'utf8')) throw new Error('short write');
    return true;
  } catch {
    try {
      if (typeof before === 'number') await files.truncate(logPath, before);
      else if (before === null) await files.remove(logPath);
    } catch {
      // Rollback is best effort.
    }
    return false;
  }
}

const FLAG_SAVE_FAILED = 'flag-save-failed';

interface LastGood {
  hash: string;
  fields: Field[];
}

// Lines saved before 0.5.0 carry a hash from the old local formula. Hashing the
// stored fields again with the package function keeps the first run after the
// upgrade from flagging every source as changed.
function baselineHash(stored: string, fields: Field[]): string {
  try {
    return fieldFingerprint(fields);
  } catch {
    return stored;
  }
}

// Only lines with a hash count, so a field-list-failed line never moves the
// baseline that later runs compare against.
function lastSuccessful(text: string | null, key: string): LastGood | null {
  if (text === null) return null;
  let found: LastGood | null = null;
  for (const raw of text.split('\n')) {
    if (raw === '') continue;
    try {
      const v = JSON.parse(raw) as { source?: unknown; hash?: unknown; fields?: unknown };
      if (v.source === key && typeof v.hash === 'string' && Array.isArray(v.fields)) {
        found = { hash: baselineHash(v.hash, v.fields as Field[]), fields: v.fields as Field[] };
      }
    } catch {
      // A damaged line is skipped.
    }
  }
  return found;
}

// The census result is copied property by property. Stringifying it whole
// would store any extra or nested property a source returns, and the product
// stores counts only.
function censusLine(result: CensusResult): CensusResult {
  const c = result.counts;
  const line: CensusResult = {
    source: result.source,
    takenAt: result.takenAt,
    version: result.version,
    ...(typeof result.basis === 'string' ? { basis: result.basis } : {}),
    total: result.total,
    counts: {
      lead: c.lead,
      'galvanized-requiring-replacement': c['galvanized-requiring-replacement'],
      unknown: c.unknown,
      'non-lead': c['non-lead'],
    },
    rawCounts: Object.fromEntries(
      Object.entries(result.rawCounts).filter((entry): entry is [string, number] => typeof entry[1] === 'number'),
    ),
  };
  return line;
}

// The newest line of the source that holds counts. A failed line has no counts
// and is skipped, so a bad day never becomes the baseline.
export function lastOkCensusLine(text: string | null, key: string): Counts | null {
  if (text === null) return null;
  let found: Counts | null = null;
  for (const raw of text.split('\n')) {
    if (raw === '') continue;
    try {
      const v = JSON.parse(raw) as { source?: unknown; failure?: unknown; counts?: { lead?: unknown; unknown?: unknown } };
      if (v.source !== key || v.failure !== undefined) continue;
      const lead = v.counts?.lead;
      const unknown = v.counts?.unknown;
      if (typeof lead === 'number' && typeof unknown === 'number') found = { lead, unknown };
    } catch {
      // A damaged line is skipped.
    }
  }
  return found;
}

// Returns true when the key produced a Census_Line.
async function censusOne(key: string, spec: SourceSpec, deps: Deps, dataDir: string): Promise<boolean> {
  const logPath = join(dataDir, 'census.jsonl');
  let ok = false;
  let summary: string;
  let line: string;
  let result: CensusResult | null = null;
  let previous: Counts | null = null;
  try {
    result = await deps.census(spec);
    summary = formatSummary(result);
    line = JSON.stringify(censusLine(result)) + '\n';
    try {
      previous = lastOkCensusLine(await deps.files.read(logPath), key);
    } catch {
      previous = null;
    }
    ok = true;
  } catch (e) {
    // A thrown error that is not a known kind is stored as bad-spec: the
    // stored kinds are a fixed list, and a fault inside one spec is the likely cause.
    const failure: FailureLine = { source: key, takenAt: new Date().toISOString(), failure: kindOf(e) ?? 'bad-spec' };
    line = JSON.stringify(failure) + '\n';
    summary = `${key} ${errorLine(e)}`;
  }
  if (!(await writeLine(deps.files, dataDir, logPath, line))) {
    deps.out(`${key} error: write-failed`);
    return false;
  }
  deps.out(summary);
  if (ok && result !== null) await flagCountDrop(key, previous, result, deps, dataDir);
  return ok;
}

async function flagCountDrop(
  key: string,
  previous: Counts | null,
  result: CensusResult,
  deps: Deps,
  dataDir: string,
): Promise<void> {
  const record = countDrop(previous, { lead: result.counts.lead, unknown: result.counts.unknown }, result.takenAt);
  if (record === null) return;
  try {
    await setCountDropFlag(deps.files, join(dataDir, 'flags.json'), key, record);
  } catch {
    deps.out(`${key} error: write-failed`);
    return;
  }
  deps.out(`count-drop: ${key}`);
}

async function fieldsOne(key: string, spec: SourceSpec, deps: Deps, dataDir: string): Promise<void> {
  const fieldsPath = join(dataDir, 'fields.jsonl');
  const flagsPath = join(dataDir, 'flags.json');
  const previous = lastSuccessful(await deps.files.read(fieldsPath), key);
  const outcome = await fieldLine(key, spec, deps);
  // The flag goes first. If the baseline moved before a failed flag save, the
  // next run would see no change and the change would be lost.
  let changed = false;
  if ('hash' in outcome && previous !== null && previous.hash !== outcome.hash) {
    changed = true;
    const diff = diffFields(previous.fields, outcome.fields);
    try {
      await setFlag(deps.files, flagsPath, key, {
        since: outcome.takenAt,
        oldHash: previous.hash,
        newHash: outcome.hash,
        ...diff,
      });
    } catch {
      throw new Error(FLAG_SAVE_FAILED);
    }
  }
  if (!(await writeLine(deps.files, dataDir, fieldsPath, JSON.stringify(outcome) + '\n'))) {
    deps.out(`${key} error: write-failed`);
    return;
  }
  if (changed) deps.out(`field-change: ${key}`);
}

export async function run(deps: Deps): Promise<number> {
  const dataDir = join(deps.appFolder, 'data');
  let exitCode = 0;
  try {
    await deps.files.makeDataFolder(dataDir);
  } catch {
    // Each write below reports its own failure.
  }
  const listed = await writeSourcesList(
    deps.files,
    join(dataDir, 'sources.json'),
    buildSourcesList(deps.registry),
    deps.out,
  );
  if (!listed) exitCode = 1;
  for (const key of registryOrder(deps.registry)) {
    const spec = deps.registry.get(key) as SourceSpec;
    try {
      if (!(await censusOne(key, spec, deps, dataDir))) exitCode = 1;
    } catch {
      exitCode = 1;
      deps.out(`${key} error: unexpected`);
    }
    try {
      await fieldsOne(key, spec, deps, dataDir);
    } catch (e) {
      if (e instanceof Error && e.message === FLAG_SAVE_FAILED) {
        exitCode = 1;
        deps.out(`${key} error: flag-save-failed`);
      } else {
        deps.out(`${key} error: unexpected`);
      }
    }
  }
  return exitCode;
}
