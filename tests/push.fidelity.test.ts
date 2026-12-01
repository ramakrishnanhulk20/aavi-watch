// Covers the source text: no table or column names in rows.ts, and which files import pg and @aavi/sources.
// Does not cover runtime behaviour of the rows or statements.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CENSUS_TABLE, FIELDS_TABLE, rowValues } from '@aavi/sources';
import { describe, expect, it } from 'vitest';
import { CENSUS, FIELDS } from '../src/push/rows.js';
import { censusFailureLine, censusLine, fieldFailureLine, fieldsLine } from './helpers/pushDoubles.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUSH_DIR = join(ROOT, 'src', 'push');
const rowsSource = readFileSync(join(PUSH_DIR, 'rows.ts'), 'utf8');

const tables = [
  { label: 'census', def: CENSUS_TABLE },
  { label: 'fields', def: FIELDS_TABLE },
];

// Plain words such as source, day or total are legitimate TS property names in rows.ts,
// so only table names, snake_case column names and the full ordered lists are forbidden.
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

describe('table and column fidelity in rows.ts', () => {
  for (const { label, def } of tables) {
    it(`does not spell the ${label} table name`, () => {
      expect(rowsSource).not.toContain(def.name);
    });

    it(`does not spell the snake_case ${label} column names`, () => {
      for (const column of def.columns.filter((c) => c.includes('_'))) {
        expect(rowsSource, column).not.toMatch(new RegExp(`\\b${escape(column)}\\b`));
      }
    });

    it(`does not hold the ordered ${label} column list`, () => {
      const separator = `[\\s,'"\`]*`;
      const ordered = new RegExp(def.columns.map((c) => `\\b${escape(c)}\\b`).join(separator));
      expect(rowsSource).not.toMatch(ordered);
    });
  }

  it('knows the names it is checking for', () => {
    expect(CENSUS_TABLE.name).toBe('census_days');
    expect(FIELDS_TABLE.name).toBe('field_days');
    expect(CENSUS_TABLE.columns).toContain('taken_at');
    expect(CENSUS_TABLE.columns).toContain('non_lead');
    expect(FIELDS_TABLE.columns).toContain('field_count');
    expect(FIELDS_TABLE.columns).toContain('fields_hash');
  });
});

describe('specs use the package definitions', () => {
  it('CENSUS.def is CENSUS_TABLE', () => {
    expect(CENSUS.def).toBe(CENSUS_TABLE);
  });

  it('FIELDS.def is FIELDS_TABLE', () => {
    expect(FIELDS.def).toBe(FIELDS_TABLE);
  });

  it.each([
    ['census line', CENSUS, censusLine()],
    ['census failure line', CENSUS, censusFailureLine()],
    ['fields line', FIELDS, fieldsLine()],
    ['field-list-failed line', FIELDS, fieldFailureLine()],
  ] as const)('params returns the rowValues output for a %s', (_name, spec, line) => {
    const parsed = (spec as typeof CENSUS).parse(line);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(spec.params(parsed.row as never)).toEqual([...rowValues(parsed.row as never)]);
  });

});

describe('imports in src/push', () => {
  const files = readdirSync(PUSH_DIR).filter((f) => f.endsWith('.ts'));
  const importing = (specifier: string): string[] => {
    const quoted = escape(specifier);
    const pattern = new RegExp(
      `(?:from\\s*|import\\s*\\(?\\s*|require\\s*\\(\\s*|import\\s+)['"]${quoted}(?:/[^'"]*)?['"]`,
    );
    return files.filter((f) => pattern.test(readFileSync(join(PUSH_DIR, f), 'utf8'))).sort();
  };

  it('only client.ts imports pg', () => {
    expect(importing('pg')).toEqual(['client.ts']);
  });

  it('only rows.ts imports @aavi/sources', () => {
    expect(importing('@aavi/sources')).toEqual(['rows.ts']);
  });
});
