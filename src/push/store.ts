import { isDeepStrictEqual } from 'node:util';
import type { TableSpec } from './rows.js';

export interface DbClient {
  query(text: string, values: unknown[]): Promise<{ rowCount: number | null; rows: unknown[] }>;
  on(event: 'error', listener: () => void): unknown;
  end(): Promise<void>;
}

export const REFUSAL_REASONS = ['unknown-source', 'constraint', 'db-error'] as const;
export type RefusalReason = (typeof REFUSAL_REASONS)[number];

export interface RefusedSource {
  source: string;
  reason: RefusalReason;
}

// Reads only the SQLSTATE code of the error, never its message. 23503 is a foreign key
// violation, which is what a city missing from the sources table causes.
export function reasonCodeOf(error: unknown): RefusalReason {
  const state = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  if (typeof state !== 'string') return 'db-error';
  if (state === '23503') return 'unknown-source';
  if (state.startsWith('23')) return 'constraint';
  return 'db-error';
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

// Read only, and only asked for a row that already differs. The table holds one row per source
// and day, so this is true when the stored row is a success taken after the file row.
export async function laterSuccessExists<R>(
  db: DbClient,
  spec: TableSpec<R>,
  key: { source: string; day: string },
  afterTakenAt: string,
): Promise<boolean> {
  const text =
    `SELECT 1 FROM ${spec.def.name} ` +
    "WHERE source = $1 AND day::text = $2 AND status = 'ok' AND taken_at > $3 LIMIT 1";
  const result = await db.query(text, [key.source, key.day, afterTakenAt]);
  return result.rows.length > 0;
}

function normal(values: unknown[]): unknown[] {
  return values.map((v) => (v === undefined ? null : v));
}

// A null count equals only a null count, so a failure row never matches a zero-count row.
export function sameRow<R>(spec: TableSpec<R>, fileRow: R, stored: R): boolean {
  return isDeepStrictEqual(normal(spec.params(stored)), normal(spec.params(fileRow)));
}
