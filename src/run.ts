import { mkdir, open, rm, stat, truncate } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface CensusResult {
  source: string;
  takenAt: string; // ISO 8601
  version: string;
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
}

export interface Sources {
  census(spec: unknown): Promise<CensusResult>;
  detroitSpec: unknown;
}

export interface Deps {
  loadSources(): Promise<Sources>;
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
  };
}

export function appFolderFromUrl(metaUrl: string): string {
  return dirname(dirname(fileURLToPath(metaUrl)));
}

const KINDS = ['feed-error', 'bad-json', 'transport-limit', 'bad-count', 'no-version', 'bad-spec'] as const;

export function errorLine(e: unknown): string {
  try {
    const kind = typeof e === 'object' && e !== null ? (e as { kind?: unknown }).kind : undefined;
    if (typeof kind === 'string' && (KINDS as readonly string[]).includes(kind)) return `error: ${kind}`;
  } catch {
    // A getter that throws is treated like any other unknown failure.
  }
  return 'error: unexpected';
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

export async function run(deps: Deps): Promise<number> {
  let summary: string;
  let line: string;
  try {
    const sources = await deps.loadSources();
    const result = await sources.census(sources.detroitSpec);
    summary = formatSummary(result);
    line = JSON.stringify(result) + '\n';
  } catch (e) {
    deps.out(errorLine(e));
    return 1;
  }
  const dataDir = join(deps.appFolder, 'data');
  const logPath = join(dataDir, 'census.jsonl');
  if (!(await writeLine(deps.files, dataDir, logPath, line))) {
    deps.out('error: write-failed');
    return 1;
  }
  deps.out(summary);
  return 0;
}