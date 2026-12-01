import { join } from 'node:path';
import { parseArgs } from './args.js';
import type { ClientConfig } from './credential.js';
import { clientConfig, readConnectionString } from './credential.js';
import { MAX_LINE, splitLines } from './lines.js';
import { capRows } from './pick.js';
import { differsLine, failLine, fileRefusedLine, summaryLine } from './report.js';
import type { FailKind, TableStats } from './report.js';
import { CENSUS, FIELDS } from './rows.js';
import type { TableSpec } from './rows.js';
import { readInput } from './safeFile.js';
import { insertRows, readBack, rowKey, sameRow } from './store.js';
import type { DbClient } from './store.js';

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
  const stats: TableStats = { lines: 0, refused: {}, pending: 0, inserted: 0, existing: 0, differs: 0, capped: 0 };
  const split = splitLines(input.bytes);
  stats.pending = split.pending;
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const accepted: string[] = [];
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
    if (parsed.ok) accepted.push(text);
    else bump(stats.refused, parsed.reason);
  }
  const { kept, capped } = capRows(spec.pick(accepted), spec.keyOf);
  stats.capped = capped;
  return { spec, stats, rows: kept };
}

// Returns true when the database steps finished. Any error becomes a fail line with no error text.
async function store<R>(db: DbClient, p: Prepared<R>, out: (line: string) => void): Promise<boolean> {
  const { spec, stats, rows } = p;
  if (rows.length === 0) return true;
  try {
    stats.inserted = await insertRows(db, spec, rows);
    stats.existing = Math.max(0, rows.length - stats.inserted);
    const stored = await readBack(db, spec, rows);
    let missing = false;
    for (const row of rows) {
      const key = spec.keyOf(row);
      const found = stored.get(rowKey(key));
      if (found === undefined) {
        missing = true;
      } else if (!sameRow(spec, row, found)) {
        stats.differs += 1;
        const line = differsLine(key.source, key.day);
        if (line !== null) out(line);
      }
    }
    if (missing) throw new Error('missing');
    return true;
  } catch {
    out(failLine('db-error', spec.file));
    return false;
  }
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
        if (!(await store(db, table, out))) code = 1;
        out(summaryLine(table.spec.file, table.stats));
      }
    } finally {
      await db.end().catch(() => {});
    }
    return code;
  } catch {
    return fail('unexpected');
  }
}
