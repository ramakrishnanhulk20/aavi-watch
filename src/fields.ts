import { fieldFingerprint } from '@aavi/sources';

export interface Field {
  name: string;
  type: string;
  // Coded values a city publishes for the field. They are part of the fingerprint.
  codes?: ReadonlyArray<string>;
}

export type FieldListOutcome =
  | { kind: 'fields'; fields: ReadonlyArray<Field> }
  | { kind: 'failed'; reason: string };

export interface FieldDiff {
  added: string[];
  removed: string[];
  changedTypes: string[];
}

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

// The spec is opaque here: this module only hands it to the package.
export interface FieldDeps<S = unknown> {
  queryFieldList(spec: S, fieldDeps?: unknown): Promise<FieldListOutcome>;
}

function byName(a: Field, b: Field): number {
  if (a.name < b.name) return -1;
  if (a.name > b.name) return 1;
  return 0;
}

// The one fingerprint Aavi uses everywhere. It lives in the package, not here.
export { fieldFingerprint as fingerprint };

export function diffFields(oldFields: ReadonlyArray<Field>, newFields: ReadonlyArray<Field>): FieldDiff {
  const before = new Map(oldFields.map((f) => [f.name, f.type]));
  const after = new Map(newFields.map((f) => [f.name, f.type]));
  const added: string[] = [];
  const removed: string[] = [];
  const changedTypes: string[] = [];
  for (const [name, type] of after) {
    if (!before.has(name)) added.push(name);
    else if (before.get(name) !== type) changedTypes.push(name);
  }
  for (const name of before.keys()) {
    if (!after.has(name)) removed.push(name);
  }
  return { added, removed, changedTypes };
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
      // Only name, type and coded values are stored. A field object can carry other properties.
      const fields: Field[] = outcome.fields
        .map((f) => (f.codes === undefined ? { name: f.name, type: f.type } : { name: f.name, type: f.type, codes: [...f.codes] }))
        .sort(byName);
      return { source: key, takenAt, fields, hash: fieldFingerprint(fields) };
    }
  } catch {
    // Any thrown error is the same fixed failure as a failed outcome.
  }
  return { source: key, takenAt, failure: 'field-list-failed' };
}
