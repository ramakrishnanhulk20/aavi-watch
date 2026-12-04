import type { CountDrop } from '@aavi/sources';
import type { Files } from './run.js';

export interface FlagRecord {
  since: string; // ISO 8601 run time
  oldHash: string;
  newHash: string;
  added: string[];
  removed: string[];
  changedTypes: string[];
  changedCodes?: string[]; // absent in a record written by 0.5.0
}

export interface CountDropEntry {
  count: 'lead' | 'unknown';
  before: number;
  after: number;
  beforeDay: string;
  afterDay: string;
}

// Raised only from the output of the package's countDrops, which holds the one count-drop rule.
// It has no hashes, so it never names a key for an agent to work on.
export interface CountDropRecord {
  kind: 'count-drop';
  since: string; // the day of the newest drop in the record
  drops: CountDropEntry[];
}

export type AnyFlag = FlagRecord | CountDropRecord;

export type Flags = Record<string, AnyFlag>;

function isCountName(v: unknown): v is 'lead' | 'unknown' {
  return v === 'lead' || v === 'unknown';
}

function isWhole(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}

// The record copies the package's output and nothing else: the source only names the flags.json entry it is
// stored under. An entry or a fall that does not say which count fell, with its two values and two days,
// adds nothing, so such an output raises no flag.
export function toCountDropRecord(source: string, entries: ReadonlyArray<CountDrop>): CountDropRecord | null {
  const drops: CountDropEntry[] = [];
  for (const entry of entries) {
    if (typeof entry !== 'object' || entry === null || !Array.isArray(entry.fell)) continue;
    if (typeof entry.day !== 'string' || typeof entry.baseDay !== 'string') continue;
    for (const fall of entry.fell as ReadonlyArray<unknown>) {
      if (typeof fall !== 'object' || fall === null) continue;
      const { count, before, after } = fall as Record<string, unknown>;
      if (!isCountName(count) || !isWhole(before) || !isWhole(after)) continue;
      drops.push({ count, before, after, beforeDay: entry.baseDay, afterDay: entry.day });
    }
  }
  const newest = drops[drops.length - 1];
  return newest === undefined ? null : { kind: 'count-drop', since: newest.afterDay, drops };
}

const DIFF_LISTS = ['added', 'removed', 'changedTypes', 'changedCodes'] as const;

// The one rule for "this flag names a change". A flag written by 0.5.0 has no
// changedCodes list, so for it the two hashes decide. backend/autofix.py holds
// the same rule as names_change, and tests/fixtures/flag-change-cases.json keeps them equal.
export function flagNamesChange(record: unknown): boolean {
  if (typeof record !== 'object' || record === null || Array.isArray(record)) return false;
  const r = record as Record<string, unknown>;
  if (r.kind === 'count-drop') return false;
  // A record whose hash is not a string is malformed and never names a change.
  if (typeof r.oldHash !== 'string' || typeof r.newHash !== 'string') return false;
  if (!Array.isArray(r.changedCodes)) return r.oldHash !== r.newHash;
  return DIFF_LISTS.some((name) => {
    const value = r[name];
    return Array.isArray(value) && value.length > 0;
  });
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'string');
}

function isFlagRecord(v: unknown): v is FlagRecord {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.since === 'string' &&
    typeof r.oldHash === 'string' &&
    typeof r.newHash === 'string' &&
    isStringArray(r.added) &&
    isStringArray(r.removed) &&
    isStringArray(r.changedTypes) &&
    (r.changedCodes === undefined || isStringArray(r.changedCodes))
  );
}

function isCountDropEntry(v: unknown): v is CountDropEntry {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    isCountName(r.count) &&
    isWhole(r.before) &&
    isWhole(r.after) &&
    typeof r.beforeDay === 'string' &&
    typeof r.afterDay === 'string'
  );
}

function isCountDropRecord(v: unknown): v is CountDropRecord {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return r.kind === 'count-drop' && typeof r.since === 'string' && Array.isArray(r.drops) && r.drops.every(isCountDropEntry);
}

// A count-drop record written by 0.5.0 holds { previous, current } pairs and no days. It is read in the
// shape this version writes, listing the counts that went down, with no base day, exactly as the
// dashboard shows it (ui/src/flagView.ts). This reads a flag that already exists and raises no new one.
function fromOldCountDrop(v: unknown): CountDropRecord | null {
  if (typeof v !== 'object' || v === null) return null;
  const r = v as Record<string, unknown>;
  if (r.kind !== 'count-drop' || typeof r.since !== 'string') return null;
  const drops: CountDropEntry[] = [];
  for (const count of ['lead', 'unknown'] as const) {
    const pair = r[count];
    if (typeof pair !== 'object' || pair === null) return null;
    const { previous, current } = pair as Record<string, unknown>;
    if (!isWhole(previous) || !isWhole(current)) return null;
    if (current < previous) drops.push({ count, before: previous, after: current, beforeDay: '', afterDay: r.since.slice(0, 10) });
  }
  return { kind: 'count-drop', since: r.since, drops };
}

// A missing file means no flags. A file that exists but does not parse throws,
// because a caller that carried on would overwrite the owner's flags with an
// empty map.
export async function readFlags(files: Files, path: string): Promise<Flags> {
  const text = await files.read(path);
  if (text === null) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('bad-flags');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('bad-flags');
  const flags: Flags = Object.create(null) as Flags;
  for (const [key, value] of Object.entries(parsed)) {
    if (isFlagRecord(value) || isCountDropRecord(value)) {
      flags[key] = value;
      continue;
    }
    const converted = fromOldCountDrop(value);
    if (converted === null) throw new Error('bad-flags');
    flags[key] = converted;
  }
  return flags;
}

async function writeFlags(files: Files, path: string, flags: Flags): Promise<void> {
  await files.write(path, JSON.stringify(flags) + '\n');
}

// Overwrites any existing entry for the key with the newest change.
export async function setFlag(files: Files, path: string, key: string, record: AnyFlag): Promise<void> {
  const flags = await readFlags(files, path);
  flags[key] = record;
  await writeFlags(files, path, flags);
}

// A field change is the flag that starts work, so a count drop never replaces
// an unread one. The count drop is then not shown for that source.
export async function setCountDropFlag(files: Files, path: string, key: string, record: CountDropRecord): Promise<void> {
  const flags = await readFlags(files, path);
  const existing = flags[key];
  if (existing !== undefined && flagNamesChange(existing)) return;
  flags[key] = record;
  await writeFlags(files, path, flags);
}

// Only an explicit call removes an entry. Nothing else in the census calls
// this, so a later differing run can never clear a flag the owner has not seen.
export async function clearFlag(files: Files, path: string, key: string): Promise<void> {
  const flags = await readFlags(files, path);
  if (!(key in flags)) return;
  delete flags[key];
  await writeFlags(files, path, flags);
}
