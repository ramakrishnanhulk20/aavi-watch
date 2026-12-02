import type { Files } from './run.js';

export interface FlagRecord {
  since: string; // ISO 8601 run time
  oldHash: string;
  newHash: string;
  added: string[];
  removed: string[];
  changedTypes: string[];
}

export interface CountPair {
  previous: number;
  current: number;
}

// Raised when the lead or unknown count falls sharply between two ok lines.
// It has no hashes, so it never names a key for an agent to work on.
export interface CountDropRecord {
  kind: 'count-drop';
  since: string; // ISO 8601, the takenAt of the line that showed the drop
  lead: CountPair;
  unknown: CountPair;
}

export type AnyFlag = FlagRecord | CountDropRecord;

export type Flags = Record<string, AnyFlag>;

export interface Counts {
  lead: number;
  unknown: number;
}

// A fall of more than 10 percent from a positive previous count. Integers are
// compared exactly, so a fall of exactly 10 percent never trips on rounding.
function fellSharply(previous: number, current: number): boolean {
  if (!Number.isSafeInteger(previous) || !Number.isSafeInteger(current)) return false;
  if (previous <= 0 || current >= previous) return false;
  return (BigInt(previous) - BigInt(current)) * 10n > BigInt(previous);
}

export function countDrop(previous: Counts | null, current: Counts, takenAt: string): CountDropRecord | null {
  if (previous === null) return null;
  if (!fellSharply(previous.lead, current.lead) && !fellSharply(previous.unknown, current.unknown)) return null;
  return {
    kind: 'count-drop',
    since: takenAt,
    lead: { previous: previous.lead, current: current.lead },
    unknown: { previous: previous.unknown, current: current.unknown },
  };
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
    isStringArray(r.changedTypes)
  );
}

function isCountPair(v: unknown): v is CountPair {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return typeof r.previous === 'number' && typeof r.current === 'number';
}

function isCountDropRecord(v: unknown): v is CountDropRecord {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return r.kind === 'count-drop' && typeof r.since === 'string' && isCountPair(r.lead) && isCountPair(r.unknown);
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
    if (!isFlagRecord(value) && !isCountDropRecord(value)) throw new Error('bad-flags');
    flags[key] = value;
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
  if (existing !== undefined && !('kind' in existing)) return;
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
