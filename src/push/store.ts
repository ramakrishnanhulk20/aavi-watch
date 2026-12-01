import { isDeepStrictEqual } from 'node:util';
import type { TableSpec } from './rows.js';

export interface DbClient {
  query(text: string, values: unknown[]): Promise<{ rowCount: number | null; rows: unknown[] }>;
  on(event: 'error', listener: () => void): unknown;
  end(): Promise<void>;
}

export function rowKey(key: { source: string; day: string }): string {
  return `${key.source}|${key.day}`;
}

// Only $n markers go into the text. Table and column names come from spec.def, which is
// the package's own constant, so no row value can reach the statement text.
function insertText(spec: TableSpec<unknown>, rowCount: number): string {
  const width = spec.def.columns.length;
  const tuples: string[] = [];
  for (let r = 0; r < rowCount; r++) {
    const marks: string[] = [];
    for (let c = 1; c <= width; c++) marks.push(`$${r * width + c}`);
    tuples.push(`(${marks.join(', ')})`);
  }
  return (
    `INSERT INTO ${spec.def.name} (${spec.def.columns.join(', ')}) VALUES ${tuples.join(', ')} ` +
    'ON CONFLICT (source, day) DO NOTHING'
  );
}

// One statement is its own transaction in Postgres, so no BEGIN or COMMIT is sent.
export async function insertRows<R>(db: DbClient, spec: TableSpec<R>, rows: R[]): Promise<number> {
  if (rows.length === 0) return 0;
  const values = rows.flatMap((row) => spec.params(row));
  const result = await db.query(insertText(spec as TableSpec<unknown>, rows.length), values);
  return result.rowCount ?? 0;
}

// The column list is the package's, with day cast to text so it never becomes a Date.
export async function readBack<R>(db: DbClient, spec: TableSpec<R>, rows: R[]): Promise<Map<string, R>> {
  const stored = new Map<string, R>();
  if (rows.length === 0) return stored;
  const keys = rows.map((row) => spec.keyOf(row));
  const columns = spec.def.columns.map((c) => (c === 'day' ? 'day::text AS day' : c)).join(', ');
  const text =
    `SELECT ${columns} FROM ${spec.def.name} ` +
    'WHERE (source, day) IN (SELECT * FROM unnest($1::text[], $2::date[]))';
  const result = await db.query(text, [keys.map((k) => k.source), keys.map((k) => k.day)]);
  for (const dbRow of result.rows) {
    const row = spec.fromStored(dbRow);
    stored.set(rowKey(spec.keyOf(row)), row);
  }
  return stored;
}

function normal(values: unknown[]): unknown[] {
  return values.map((v) => (v === undefined ? null : v));
}

// A null count equals only a null count, so a failure row never matches a zero-count row.
export function sameRow<R>(spec: TableSpec<R>, fileRow: R, stored: R): boolean {
  return isDeepStrictEqual(normal(spec.params(stored)), normal(spec.params(fileRow)));
}
