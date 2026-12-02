// Covers Property 7: statements are fixed in shape and carry no row values.
// Does not cover a real database or the read-back comparison.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CENSUS_TABLE, FIELDS_TABLE, parseCensusLine, parseFieldsLine, rowValues } from '@aavi/sources';
import { generatedFiles, runPosix } from './helpers/pushGen.js';

type Def = { name: string; columns: readonly string[] };

const tuple = (values: readonly unknown[]): string => JSON.stringify(values.map((v) => (v === undefined ? null : v)));

function highestMarker(text: string): number {
  const found = [...text.matchAll(/\$(\d+)/g)].map((m) => Number(m[1]));
  return found.length === 0 ? 0 : Math.max(...found);
}

function expectedInsert(def: Def, rowCount: number): string {
  const width = def.columns.length;
  const tuples: string[] = [];
  for (let r = 0; r < rowCount; r++) {
    const marks: string[] = [];
    for (let c = 1; c <= width; c++) marks.push(`$${r * width + c}`);
    tuples.push(`(${marks.join(', ')})`);
  }
  return `INSERT INTO ${def.name} (${def.columns.join(', ')}) VALUES ${tuples.join(', ')} ON CONFLICT (source, day) DO NOTHING`;
}

function fileTuples(body: string, parse: (line: string) => unknown): Set<string> {
  const lines = body === '' ? [] : body.split('\n');
  lines.pop();
  const all = new Set<string>();
  for (const line of lines) {
    const row = parse(line);
    if (typeof row === 'object' && row !== null) all.add(tuple(rowValues(row as never)));
  }
  return all;
}

describe('push statement shape', () => {
  it('Property 7: statements are fixed in shape', async () => {
    // **Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.5, 18.3, 18.12**
    await fc.assert(
      fc.asyncProperty(generatedFiles, async (files) => {
        const r = await runPosix({ census: files.census.body, fields: files.fields.body });
        const tables = [
          { def: CENSUS_TABLE as Def, body: files.census.body, parse: parseCensusLine },
          { def: FIELDS_TABLE as Def, body: files.fields.body, parse: parseFieldsLine },
        ];

        for (const q of r.db.queries) {
          expect(q.text).not.toMatch(/^\s*(BEGIN|COMMIT)\b/i);
          expect(/^(INSERT|SELECT) /.test(q.text)).toBe(true);
          expect(q.text).not.toMatch(/['"]/);
          expect(highestMarker(q.text)).toBe(q.values.length);
          // Long values such as hashes and timestamps must never be written into the text.
          for (const v of q.values.flat()) {
            if (typeof v === 'string' && v.length >= 10) expect(q.text.includes(v)).toBe(false);
          }
        }

        for (const { def, body, parse } of tables) {
          const inserts = r.db.inserts().filter((q) => q.text.startsWith(`INSERT INTO ${def.name} `));
          const sourceCol = def.columns.indexOf('source');
          const seen = new Set<string>();
          for (const q of inserts) {
            const sourcesInInsert = new Set<string>();
            for (let at = 0; at < q.values.length; at += def.columns.length) {
              sourcesInInsert.add(String(q.values[at + sourceCol]));
            }
            // One insert carries one source, and a source is inserted once per table.
            expect(sourcesInInsert.size).toBe(1);
            const [only] = [...sourcesInInsert];
            expect(seen.has(only)).toBe(false);
            seen.add(only);
          }
          const known = fileTuples(body, parse as (line: string) => unknown);
          for (const q of inserts) {
            const width = def.columns.length;
            expect(q.values.length % width).toBe(0);
            expect(q.text).toBe(expectedInsert(def, q.values.length / width));
            expect(q.text.endsWith(' ON CONFLICT (source, day) DO NOTHING')).toBe(true);
            for (let at = 0; at < q.values.length; at += width) {
              expect(known.has(tuple(q.values.slice(at, at + width)))).toBe(true);
            }
          }
          const columns = def.columns.map((c) => (c === 'day' ? 'day::text AS day' : c)).join(', ');
          const selectText =
            `SELECT ${columns} FROM ${def.name} ` +
            'WHERE (source, day) IN (SELECT * FROM unnest($1::text[], $2::date[]))';
          for (const q of r.db.selects().filter((s) => s.text.startsWith(`SELECT ${columns} FROM ${def.name} `))) {
            expect(q.text).toBe(selectText);
            expect(q.values).toHaveLength(2);
          }
        }
        for (const q of r.db.selects()) {
          expect(tables.some(({ def }) => q.text.includes(` FROM ${def.name} `))).toBe(true);
        }
      }),
      { numRuns: 200 },
    );
  }, 120_000);
});
