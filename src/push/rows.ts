import {
  CENSUS_TABLE,
  FIELDS_TABLE,
  dayRows,
  parseCensusLine,
  parseFieldsLine,
  parseStoredRow,
  rowValues,
} from '@aavi/sources';
import type { CensusDayRow, FieldsDayRow } from '@aavi/sources';

export type CensusRow = CensusDayRow;
export type FieldsRow = FieldsDayRow;

export type Parsed<R> = { ok: true; row: R } | { ok: false; reason: string };

export interface TableSpec<R> {
  file: 'census.jsonl' | 'fields.jsonl';
  def: { name: string; columns: readonly string[] };
  // Never throws. A refusal carries a code from REASONS.
  parse(line: string): Parsed<R>;
  // Takes the raw text of the lines parse accepted, because the package's dayRows works on lines.
  // Returns one row per source and day. Lines the package drops are absent from the result.
  pick(acceptedLines: readonly string[]): R[];
  keyOf(row: R): { source: string; day: string };
  params(row: R): unknown[];
  // Throws on a stored row the package refuses. The caller treats that as a database error.
  fromStored(dbRow: unknown): R;
}

// Codes the package gives, plus the codes of the row checks, plus the fallback.
const REASONS: ReadonlySet<string> = new Set([
  'unknown-source',
  'bad-count',
  'bad-version',
  'bad-basis',
  'bad-time',
  'bad-hash',
  'bad-shape',
  'too-long',
  'extra-key',
  'bad-key',
  'bad-source',
  'bad-day',
  'text-too-long',
  'bad-line',
]);

const SOURCE_KEY = /^[a-z][a-z0-9]{0,31}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// The package names the four classes this way. The columns are mapped by rowValues, not here.
const COUNT_KEYS = ['lead', 'galvanized-requiring-replacement', 'unknown', 'non-lead'];
const MAX_TEXT = 64;
const MAX_STAMP = 40;

function reasonOf(code: string): string {
  return REASONS.has(code) ? code : 'bad-line';
}

function whole(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function textOk(value: unknown, max: number): boolean {
  return value === null || (typeof value === 'string' && value.length <= max);
}

function validDay(day: unknown): boolean {
  if (typeof day !== 'string' || !DAY.test(day)) return false;
  const t = Date.parse(`${day}T00:00:00.000Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

// Returns a refusal code, or null when the row passes. A null count is allowed only when the
// package set a failure status, so a success row with a missing count is refused.
function checkCommon(row: CensusRow | FieldsRow): string | null {
  if (typeof row.source !== 'string' || !SOURCE_KEY.test(row.source)) return 'bad-source';
  if (!validDay(row.day)) return 'bad-day';
  if (!textOk(row.takenAt, MAX_STAMP) || !textOk(row.status, MAX_TEXT)) return 'text-too-long';
  return null;
}

function checkCensus(row: CensusRow): string | null {
  const common = checkCommon(row);
  if (common) return common;
  if (!textOk(row.version, MAX_TEXT) || !textOk(row.basis, MAX_TEXT)) return 'text-too-long';
  if (row.status === 'ok') {
    if (!whole(row.total) || row.counts === null) return 'bad-count';
  } else if (row.total !== null || row.counts !== null) {
    return 'bad-count';
  }
  if (row.counts !== null) {
    const keys = Object.keys(row.counts);
    if (keys.length !== COUNT_KEYS.length || !COUNT_KEYS.every((k) => keys.includes(k))) return 'bad-key';
    for (const k of COUNT_KEYS) {
      if (!whole((row.counts as Record<string, unknown>)[k])) return 'bad-count';
    }
  }
  return null;
}

function checkFields(row: FieldsRow): string | null {
  const common = checkCommon(row);
  if (common) return common;
  if (!textOk(row.fieldsHash, 128)) return 'text-too-long';
  if (row.status === 'ok') {
    if (!whole(row.fieldCount) || row.fieldsHash === null) return 'bad-count';
  } else if (row.fieldCount !== null || row.fieldsHash !== null) {
    return 'bad-count';
  }
  return null;
}

function makeSpec<R extends CensusRow | FieldsRow>(opts: {
  file: TableSpec<R>['file'];
  kind: R['kind'];
  def: { name: string; columns: readonly string[] };
  parseLine: (line: string) => R | string;
  check: (row: R) => string | null;
  select: (lines: readonly string[]) => R[];
}): TableSpec<R> {
  if (opts.def.columns.length > 32) throw new Error('too many columns');
  return {
    file: opts.file,
    def: opts.def,
    parse(line) {
      try {
        const result = opts.parseLine(line);
        if (typeof result === 'string') return { ok: false, reason: reasonOf(result) };
        if (typeof result !== 'object' || result === null || result.kind !== opts.kind) {
          return { ok: false, reason: 'bad-line' };
        }
        const failed = opts.check(result);
        return failed ? { ok: false, reason: reasonOf(failed) } : { ok: true, row: result };
      } catch {
        return { ok: false, reason: 'bad-line' };
      }
    },
    pick: (lines) => opts.select(lines),
    keyOf: (row) => ({ source: row.source, day: row.day }),
    params: (row) => [...rowValues(row)],
    fromStored(dbRow) {
      const result = parseStoredRow(dbRow);
      if (typeof result === 'string' || result.kind !== opts.kind) throw new Error('stored-row');
      return result as R;
    },
  };
}

export const CENSUS: TableSpec<CensusRow> = makeSpec<CensusRow>({
  file: 'census.jsonl',
  kind: 'census',
  def: CENSUS_TABLE,
  parseLine: (line) => parseCensusLine(line),
  check: checkCensus,
  select: (lines) => dayRows(lines).census,
});

export const FIELDS: TableSpec<FieldsRow> = makeSpec<FieldsRow>({
  file: 'fields.jsonl',
  kind: 'fields',
  def: FIELDS_TABLE,
  parseLine: (line) => parseFieldsLine(line),
  check: checkFields,
  select: (lines) => dayRows(lines).fields,
});
