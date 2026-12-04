import { flagNamesChange } from '../../src/flags.js';

export interface FlagDrop {
  count: 'lead' | 'unknown';
  before: number;
  after: number;
  beforeDay: string;
  afterDay: string;
}

export type FlagView =
  | { kind: 'field'; key: string; since: string; lists: Array<{ label: string; names: string[] }>; namesChange: boolean }
  | { kind: 'drop'; key: string; drops: FlagDrop[] }
  | { kind: 'unrecognized'; key: string };

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isNames(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'string');
}

function isCount(v: unknown): v is 'lead' | 'unknown' {
  return v === 'lead' || v === 'unknown';
}

function toDrop(v: unknown): FlagDrop | null {
  if (!isObj(v)) return null;
  const { count, before, after, beforeDay, afterDay } = v;
  if (!isCount(count) || !isNum(before) || !isNum(after)) return null;
  if (typeof beforeDay !== 'string' || typeof afterDay !== 'string') return null;
  return { count, before, after, beforeDay, afterDay };
}

// A record written by 0.5.0 holds {previous, current} pairs and no days. Only a
// count that fell is a drop. The earlier day is not in that shape, so it is empty.
function fromOldShape(r: Obj, since: string): FlagDrop[] | null {
  const drops: FlagDrop[] = [];
  for (const count of ['lead', 'unknown'] as const) {
    const pair = r[count];
    if (!isObj(pair) || !isNum(pair.previous) || !isNum(pair.current)) return null;
    if (pair.current < pair.previous) {
      drops.push({ count, before: pair.previous, after: pair.current, beforeDay: '', afterDay: since.slice(0, 10) });
    }
  }
  return drops;
}

function dropView(key: string, r: Obj): FlagView | null {
  if (Array.isArray(r.drops)) {
    const drops: FlagDrop[] = [];
    for (const entry of r.drops) {
      const drop = toDrop(entry);
      if (drop === null) return null;
      drops.push(drop);
    }
    return { kind: 'drop', key, drops };
  }
  if (typeof r.since !== 'string') return null;
  const drops = fromOldShape(r, r.since);
  return drops === null ? null : { kind: 'drop', key, drops };
}

const FIELD_LISTS: ReadonlyArray<[string, string]> = [
  ['added', 'Added'],
  ['removed', 'Removed'],
  ['changedTypes', 'Type changed'],
  ['changedCodes', 'Codes changed'],
];

function fieldView(key: string, r: Obj): FlagView | null {
  if (typeof r.since !== 'string') return null;
  const lists: Array<{ label: string; names: string[] }> = [];
  for (const [field, label] of FIELD_LISTS) {
    const value = r[field];
    // changedCodes is absent in a record written by 0.5.0.
    if (value === undefined && field === 'changedCodes') continue;
    if (!isNames(value)) return null;
    if (value.length > 0) lists.push({ label, names: value });
  }
  return { kind: 'field', key, since: r.since, lists, namesChange: flagNamesChange(r) };
}

export function toFlagView(key: string, record: unknown): FlagView {
  try {
    if (isObj(record)) {
      const view = record.kind === 'count-drop' ? dropView(key, record) : record.kind === undefined ? fieldView(key, record) : null;
      if (view !== null) return view;
    }
  } catch {
    // A hostile getter or proxy lands here. The entry is shown as unrecognized.
  }
  return { kind: 'unrecognized', key };
}
