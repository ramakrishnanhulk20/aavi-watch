import type { Dropped } from './dropped.js';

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
  skippedBytes: number;
  refusedSources?: Record<string, string>;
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

function refusedSourcePairs(refused: Record<string, string> | undefined): string[] {
  return Object.entries(refused ?? {})
    .map(([source, reason]): [string, string] => [KEY.test(source) ? source : 'bad-line', code(reason)])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([source, reason]) => `${source}=${reason}`);
}

// Keeps leading items while the joined text fits, then ends with `+N` for the N items left out.
function fit(items: string[], budget: number): string {
  const whole = items.join(',');
  if (whole.length <= budget) return whole;
  for (let kept = items.length - 1; kept >= 0; kept--) {
    const text = [...items.slice(0, kept), `+${items.length - kept}`].join(',');
    if (text.length <= budget) return text;
  }
  return '+';
}

export const MAX_SUMMARY = 200;

// Bytes the Staging_Script cut from the front of each staged file. Only a count above 0 is shown.
function droppedText(dropped: Dropped | undefined): string {
  if (dropped === undefined) return '';
  let text = '';
  for (const name of ['census', 'fields'] as const) {
    const n = dropped[name];
    if (Number.isSafeInteger(n) && n > 0) text += ` skipped ${name} ${n}b`;
  }
  return text;
}

// The counts and both skipped figures come first and are never cut. Only the two lists shrink, so the
// scheduler, which keeps 200 characters, never loses a skipped figure.
export function summaryLine(file: string, s: TableStats, dropped?: Dropped): string {
  const head = [
    fileName(file),
    'lines', count(s.lines),
    'refused',
  ].join(' ');
  const tail = [
    'pending', count(s.pending),
    'inserted', count(s.inserted),
    'existing', count(s.existing),
    'differs', count(s.differs),
    'capped', count(s.capped),
    'skipped', count(s.skippedBytes),
  ].join(' ') + droppedText(dropped);

  const refused = refusedList(s.refused).split(',');
  const sources = refusedSourcePairs(s.refusedSources);
  const label = ' refused-sources ';
  const room = MAX_SUMMARY - head.length - 1 - 1 - tail.length;

  if (sources.length === 0) return `${head} ${fit(refused, room)} ${tail}`;

  const refusedText = fit(refused, Math.max(1, Math.floor(room / 2)));
  const base = `${head} ${refusedText} ${tail}`;
  const budget = MAX_SUMMARY - base.length - label.length;
  return budget < 2 ? base : `${base}${label}${fit(sources, budget)}`;
}

// The caller prints nothing when this returns null.
export function differsLine(source: string, day: string, laterOk: ReadonlySet<string>): string | null {
  if (!KEY.test(source) || !DAY.test(day)) return null;
  return laterOk.has(`${source} ${day}`) ? `differs ${source} ${day} later-ok` : `differs ${source} ${day}`;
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
