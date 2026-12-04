import { join } from 'node:path';
import { parseArgs } from './args.js';
import type { ClientConfig } from './credential.js';
import { clientConfig, readConnectionString } from './credential.js';
import { DROPPED_FILE, readDropped } from './dropped.js';
import { MAX_LINE, laterOkDays, splitLines } from './lines.js';
import type { CensusLine } from './lines.js';
import { capRows } from './pick.js';
import { differsLine, failLine, fileRefusedLine, summaryLine } from './report.js';
import type { FailKind, TableStats } from './report.js';
import { CENSUS, FIELDS } from './rows.js';
import type { TableSpec } from './rows.js';
import { readInput } from './safeFile.js';
import { insertRows, readBack, reasonCodeOf, rowKey, sameRow } from './store.js';
import type { DbClient, RefusedSource } from './store.js';

export interface PushDeps {
  argv: readonly string[];
  env: Readonly<Record<string, string | undefined>>;
  out: (line: string) => void;
  connect: (config: ClientConfig) => Promise<DbClient>;
}

// What one table keeps between the file step and the database step.
interface Prepared<R> {
  spec: TableSpec<R>;
  stats: TableStats;
  rows: R[];
  laterOk: Set<string>;
}

const bump = (counts: Record<string, number>, reason: string): void => {
  counts[reason] = (counts[reason] ?? 0) + 1;
};

// Returns null when the file is refused. The refusal line is printed here.
async function prepare<R>(
  spec: TableSpec<R>,
  data: string,
  ownerUid: number,
  out: (line: string) => void,
): Promise<Prepared<R> | null> {
  const input = await readInput(join(data, spec.file), ownerUid);
  if (!input.ok) {
    out(fileRefusedLine(spec.file, input.reason));
    return null;
  }
  const stats: TableStats = { lines: 0, refused: {}, pending: 0, inserted: 0, existing: 0, differs: 0, capped: 0, skippedBytes: input.skippedBytes };
  const split = splitLines(input.bytes, input.skippedBytes);
  stats.pending = split.pending;
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const accepted: string[] = [];
  const fileLines: CensusLine[] = [];
  for (const raw of split.lines) {
    stats.lines += 1;
    if (raw.length > MAX_LINE) {
      bump(stats.refused, 'line-too-long');
      continue;
    }
    let text: string;
    try {
      text = decoder.decode(raw);
    } catch {
      bump(stats.refused, 'bad-utf8');
      continue;
    }
    const parsed = spec.parse(text);
    if (parsed.ok) {
      accepted.push(text);
      const { source, day } = spec.keyOf(parsed.row);
      const status = (parsed.row as { status?: unknown }).status;
      fileLines.push({ source, day, status: typeof status === 'string' ? status : null });
    } else {
      bump(stats.refused, parsed.reason);
    }
  }
  const { kept, capped } = capRows(spec.pick(accepted), spec.keyOf);
  stats.capped = capped;
  return { spec, stats, rows: kept, laterOk: laterOkDays(fileLines) };
}

function groupBySource<R>(spec: TableSpec<R>, rows: R[]): Map<string, R[]> {
  const groups = new Map<string, R[]>();
  for (const row of rows) {
    const source = spec.keyOf(row).source;
    const group = groups.get(source);
    if (group) group.push(row);
    else groups.set(source, [row]);
  }
  return groups;
}

// One insert per source, each in its own try/catch, so a source the Store refuses cannot stop
// the others. Returns the refused sources. Their reason is a fixed code, never the error text.
async function store<R>(db: DbClient, p: Prepared<R>, out: (line: string) => void): Promise<RefusedSource[]> {
  const { spec, stats, rows } = p;
  const refused: RefusedSource[] = [];
  for (const [source, sourceRows] of groupBySource(spec, rows)) {
    try {
      const inserted = await insertRows(db, spec, sourceRows);
      stats.inserted += inserted;
      stats.existing += Math.max(0, sourceRows.length - inserted);
      const stored = await readBack(db, spec, sourceRows);
      let missing = false;
      for (const row of sourceRows) {
        const key = spec.keyOf(row);
        const found = stored.get(rowKey(key));
        if (found === undefined) {
          missing = true;
        } else if (!sameRow(spec, row, found)) {
          stats.differs += 1;
          const line = differsLine(key.source, key.day, p.laterOk);
          if (line !== null) out(line);
        }
      }
      if (missing) throw new Error('missing');
    } catch (error) {
      refused.push({ source, reason: reasonCodeOf(error) });
    }
  }
  if (refused.length > 0) {
    stats.refusedSources = Object.fromEntries(refused.map((r) => [r.source, r.reason]));
    out(failLine('db-error', spec.file));
  }
  return refused;
}

export async function runPush(deps: PushDeps): Promise<number> {
  const { out } = deps;
  const fail = (kind: FailKind): number => {
    out(failLine(kind));
    return 1;
  };

  const args = parseArgs(deps.argv);
  if (args === null) {
    out('census-push: usage');
    return 2;
  }

  try {
    const secret = await readConnectionString(deps.env);
    if (secret === null) return fail('no-credential');
    const config = clientConfig(secret);
    if (config === null) return fail('bad-credential');

    let code = 0;
    const dropped = await readDropped(join(args.data, DROPPED_FILE), args.ownerUid);
    if (dropped.unreadable) out('dropped-unreadable');
    const tables: Prepared<unknown>[] = [];
    for (const spec of [CENSUS, FIELDS] as TableSpec<unknown>[]) {
      try {
        const prepared = await prepare(spec, args.data, args.ownerUid, out);
        if (prepared === null) code = 1;
        else tables.push(prepared);
      } catch {
        out(failLine('unexpected', spec.file));
        code = 1;
      }
    }

    let db: DbClient;
    try {
      db = await deps.connect(config);
    } catch {
      return fail('db-error');
    }
    try {
      for (const table of tables) {
        if ((await store(db, table, out)).length > 0) code = 1;
        out(summaryLine(table.spec.file, table.stats, dropped.counts));
      }
    } finally {
      await db.end().catch(() => {});
    }
    return code;
  } catch {
    return fail('unexpected');
  }
}
