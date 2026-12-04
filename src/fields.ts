import { FINGERPRINT_SCHEME, fieldFingerprint, type FieldInfo } from '@aavi/sources';

// The package's own coded value, { code, label }. Its index does not export the name, so it is
// taken from FieldInfo, which keeps the two in step when the package changes.
export type CodedValue = NonNullable<FieldInfo['codes']>[number];

export interface Field {
  name: string;
  type: string;
  // Coded values a city publishes for the field. They are part of the fingerprint.
  codes?: ReadonlyArray<CodedValue>;
}

// A field read back from the Fields_File. A line written by 0.11 holds its coded values as plain strings.
export interface StoredField {
  name: string;
  type: string;
  codes?: ReadonlyArray<string | CodedValue>;
}

// The part that both schemes cover: labels are left out, because a fields-v1 line has none.
export interface CommonField {
  name: string;
  type: string;
  codes?: ReadonlyArray<string>;
}

export type FieldListOutcome =
  | { kind: 'fields'; fields: ReadonlyArray<Field> }
  | { kind: 'failed'; reason: string };

export interface FieldDiff {
  added: string[];
  removed: string[];
  changedTypes: string[];
  changedCodes: string[];
}

// Exactly the four keys the package's parseFieldsLine accepts. The push refuses any other key.
export interface FieldLine {
  source: string;
  takenAt: string;
  fields: ReadonlyArray<Field>;
  hash: string;
}

export interface FieldFailureLine {
  source: string;
  takenAt: string;
  failure: 'field-list-failed';
}

export interface Baseline {
  fields: ReadonlyArray<StoredField>;
  hash: string;
}

export type FieldDecision = { kind: 'append' } | { kind: 'flag'; diff: FieldDiff };

// The spec is opaque here: this module only hands it to the package.
export interface FieldDeps<S = unknown> {
  queryFieldList(spec: S, fieldDeps?: unknown): Promise<FieldListOutcome>;
}

const FIELDS_V1 = 'fields-v1';

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function byName(a: { name: string }, b: { name: string }): number {
  return compareText(a.name, b.name);
}

// The one fingerprint Aavi uses everywhere. It lives in the package, not here.
export { fieldFingerprint as fingerprint };

function codeOf(value: string | CodedValue): string {
  return typeof value === 'string' ? value : value.code;
}

function holdsString(codes: ReadonlyArray<string | CodedValue> | undefined): boolean {
  return codes !== undefined && codes.some((c) => typeof c === 'string');
}

// Sorted and without repeats, so two lists compare equal exactly when they hold the same set.
function setOf(keys: ReadonlyArray<string>): string[] {
  return [...new Set(keys)].sort(compareText);
}

// A field with coded values on one side and none on the other counts as changed, as it does in the hash.
function sameCodes(
  a: ReadonlyArray<string | CodedValue> | undefined,
  b: ReadonlyArray<string | CodedValue> | undefined,
): boolean {
  if (a === undefined || b === undefined) return a === b;
  const withLabels = !holdsString(a) && !holdsString(b);
  const keyOf = (c: string | CodedValue): string =>
    withLabels && typeof c !== 'string' ? JSON.stringify([c.code, c.label]) : codeOf(c);
  return JSON.stringify(setOf(a.map(keyOf))) === JSON.stringify(setOf(b.map(keyOf)));
}

// Each name lands in at most one list: a changed type is reported as that alone.
export function diffFields(oldFields: ReadonlyArray<StoredField>, newFields: ReadonlyArray<StoredField>): FieldDiff {
  const before = new Map(oldFields.map((f) => [f.name, f]));
  const after = new Map(newFields.map((f) => [f.name, f]));
  const added: string[] = [];
  const removed: string[] = [];
  const changedTypes: string[] = [];
  const changedCodes: string[] = [];
  for (const [name, field] of after) {
    const old = before.get(name);
    if (old === undefined) added.push(name);
    else if (old.type !== field.type) changedTypes.push(name);
    else if (!sameCodes(old.codes, field.codes)) changedCodes.push(name);
  }
  for (const name of before.keys()) {
    if (!after.has(name)) removed.push(name);
  }
  return { added, removed, changedTypes, changedCodes };
}

export function isEmptyDiff(d: FieldDiff): boolean {
  return d.added.length === 0 && d.removed.length === 0 && d.changedTypes.length === 0 && d.changedCodes.length === 0;
}

// A line does not record its scheme. Only 0.11 wrote coded values as plain strings, and a line with
// no coded values hashes the same under both schemes, so the current scheme is exact for it.
export function schemeOf(line: { fields: ReadonlyArray<StoredField> }): string {
  return line.fields.some((f) => holdsString(f.codes)) ? FIELDS_V1 : FINGERPRINT_SCHEME;
}

function common(fields: ReadonlyArray<StoredField>): CommonField[] {
  return [...fields]
    .sort(byName)
    .map((f) => (f.codes === undefined ? { name: f.name, type: f.type } : { name: f.name, type: f.type, codes: setOf(f.codes.map(codeOf)) }));
}

export function commonPart(a: ReadonlyArray<StoredField>, b: ReadonlyArray<StoredField>): [CommonField[], CommonField[]] {
  return [common(a), common(b)];
}

// Pure: the caller does every read and write. A diff with four empty lists is an append, never a flag.
export function decideField(baseline: Baseline | null, next: FieldLine, currentScheme: string): FieldDecision {
  if (baseline === null) return { kind: 'append' };
  let diff: FieldDiff;
  if (schemeOf(baseline) === currentScheme) {
    if (baseline.hash === next.hash) return { kind: 'append' };
    diff = diffFields(baseline.fields, next.fields);
  } else {
    const [before, after] = commonPart(baseline.fields, next.fields);
    if (JSON.stringify(before) === JSON.stringify(after)) return { kind: 'append' };
    diff = diffFields(before, after);
  }
  return isEmptyDiff(diff) ? { kind: 'append' } : { kind: 'flag', diff };
}

export async function fieldLine<S>(
  key: string,
  spec: S,
  deps: FieldDeps<S>,
): Promise<FieldLine | FieldFailureLine> {
  const takenAt = new Date().toISOString();
  try {
    const outcome = await deps.queryFieldList(spec);
    if (outcome.kind === 'fields') {
      // Only name, type and coded values are stored, each coded value as exactly its code and label,
      // because the push refuses a field or a coded value that carries any other key.
      const fields: Field[] = outcome.fields
        .map((f) =>
          f.codes === undefined
            ? { name: f.name, type: f.type }
            : { name: f.name, type: f.type, codes: f.codes.map((c) => ({ code: c.code, label: c.label })) },
        )
        .sort(byName);
      return { source: key, takenAt, fields, hash: fieldFingerprint(fields) };
    }
  } catch {
    // Any thrown error is the same fixed failure as a failed outcome.
  }
  return { source: key, takenAt, failure: 'field-list-failed' };
}
