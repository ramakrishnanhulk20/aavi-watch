import type { Files } from './run.js';

export interface FlagRecord {
  since: string; // ISO 8601 run time
  oldHash: string;
  newHash: string;
  added: string[];
  removed: string[];
  changedTypes: string[];
}

export type Flags = Record<string, FlagRecord>;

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
    if (!isFlagRecord(value)) throw new Error('bad-flags');
    flags[key] = value;
  }
  return flags;
}

async function writeFlags(files: Files, path: string, flags: Flags): Promise<void> {
  await files.write(path, JSON.stringify(flags) + '\n');
}

// Overwrites any existing entry for the key with the newest change.
export async function setFlag(files: Files, path: string, key: string, record: FlagRecord): Promise<void> {
  const flags = await readFlags(files, path);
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
