export type FailKind = 'usage' | 'no-credential' | 'bad-credential' | 'db-error' | 'unexpected';
export type FileName = 'census.jsonl' | 'fields.jsonl';

export interface TableStats {
  lines: number;
  refused: Record<string, number>;
  pending: number;
  inserted: number;
  existing: number;
  differs: number;
  capped: number;
}

const KEY = /^[a-z][a-z0-9]{0,31}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CODE = /^[a-z][a-z0-9-]{0,31}$/;
const FAIL_KINDS: readonly string[] = ['usage', 'no-credential', 'bad-credential', 'db-error', 'unexpected'];
const FILES: readonly string[] = ['census.jsonl', 'fields.jsonl'];

// Every value printed here passes through one of these guards. A value that fails is replaced by a
// fixed word, so text from a file line or a Store value can never reach the journal.
function code(value: string): string {
  return CODE.test(value) ? value : 'bad-line';
}

function count(value: number): string {
  return Number.isSafeInteger(value) && value >= 0 ? String(value) : '0';
}

function fileName(file: string): string {
  return FILES.includes(file) ? file : 'unknown';
}

function refusedList(refused: Record<string, number>): string {
  const merged = new Map<string, number>();
  for (const [reason, n] of Object.entries(refused)) {
    if (!Number.isSafeInteger(n) || n <= 0) continue;
    const safe = code(reason);
    merged.set(safe, (merged.get(safe) ?? 0) + n);
  }
  if (merged.size === 0) return '0';
  return [...merged.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([reason, n]) => `${reason}=${n}`)
    .join(',');
}

export function summaryLine(file: string, s: TableStats): string {
  return [
    fileName(file),
    'lines', count(s.lines),
    'refused', refusedList(s.refused),
    'pending', count(s.pending),
    'inserted', count(s.inserted),
    'existing', count(s.existing),
    'differs', count(s.differs),
    'capped', count(s.capped),
  ].join(' ');
}

// The caller prints nothing when this returns null.
export function differsLine(source: string, day: string): string | null {
  if (!KEY.test(source) || !DAY.test(day)) return null;
  return `differs ${source} ${day}`;
}

export function fileRefusedLine(file: string, reason: string): string {
  return `${fileName(file)} refused ${code(reason)}`;
}

export function failLine(kind: FailKind, file?: string): string {
  const safeKind = FAIL_KINDS.includes(kind) ? kind : 'unexpected';
  return file === undefined
    ? `census-push: fail ${safeKind}`
    : `census-push: fail ${safeKind} ${fileName(file)}`;
}
