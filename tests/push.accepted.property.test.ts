// Covers Property 3: only accepted rows are sent, once per key, with a fake database.
// Does not cover the real database, the real files on a server, or the output format.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CENSUS_TABLE, FIELDS_TABLE, parseCensusLine, parseFieldsLine, rowValues } from '@aavi/sources';
import { type GeneratedFile, generatedFiles, runPosix } from './helpers/pushGen.js';
import { lastUsableDayOffset } from './helpers/pushDoubles.js';

const MAX_LINE = 65_536;

interface Oracle {
  // key -> every tuple an accepted line could give for that key
  accepted: Map<string, Set<string>>;
  // keys of refused lines that no accepted line shares
  refusedOnly: Set<string>;
}

const tuple = (values: readonly unknown[]): string => JSON.stringify(values.map((v) => (v === undefined ? null : v)));

function oracle(file: GeneratedFile, parse: (line: string) => unknown): Oracle {
  const lines = file.body === '' ? [] : file.body.split('\n');
  // The split leaves an empty tail after a final newline, or the unterminated line, which is pending and never sent.
  lines.pop();
  const accepted = new Map<string, Set<string>>();
  const refused = new Set<string>();
  for (const line of lines) {
    let key: string | null = null;
    if (Buffer.byteLength(line, 'utf8') <= MAX_LINE) {
      const row = parse(line);
      if (typeof row === 'object' && row !== null) {
        const r = row as { source: string; day: string };
        key = `${r.source}|${r.day}`;
        const set = accepted.get(key) ?? new Set<string>();
        set.add(tuple(rowValues(row as never)));
        accepted.set(key, set);
        continue;
      }
    }
    try {
      const bag = JSON.parse(line) as { source?: unknown; takenAt?: unknown };
      if (typeof bag.source === 'string' && typeof bag.takenAt === 'string') {
        refused.add(`${bag.source}|${bag.takenAt.slice(0, 10)}`);
      }
    } catch {
      // damaged JSON has no key to compare
    }
  }
  const refusedOnly = new Set([...refused].filter((k) => !accepted.has(k)));
  return { accepted, refusedOnly };
}

function sent(values: unknown[], width: number): string[] {
  const rows: string[] = [];
  for (let at = 0; at < values.length; at += width) rows.push(tuple(values.slice(at, at + width)));
  return rows;
}

describe('push accepted rows only', () => {
  it('the generated days are all usable today', () => {
    expect(lastUsableDayOffset()).toBeGreaterThanOrEqual(5);
  });

  it('Property 3: only accepted rows are sent, once per key', async () => {
    // **Validates: Requirements 7.5, 7.6, 7.7, 7.8, 7.10, 7.11, 8.3, 18.7**
    await fc.assert(
      fc.asyncProperty(generatedFiles, async (files) => {
        const r = await runPosix({ census: files.census.body, fields: files.fields.body });
        const cases = [
          { def: CENSUS_TABLE, file: files.census, parse: parseCensusLine },
          { def: FIELDS_TABLE, file: files.fields, parse: parseFieldsLine },
        ];
        for (const { def, file, parse } of cases) {
          const o = oracle(file, parse as (line: string) => unknown);
          const rows = r.db
            .inserts()
            .filter((q) => q.text.startsWith(`INSERT INTO ${def.name} `))
            .flatMap((q) => sent(q.values, def.columns.length));
          const keyIndex = [def.columns.indexOf('source'), def.columns.indexOf('day')];
          const keys = rows.map((t) => {
            const v = JSON.parse(t) as unknown[];
            return `${String(v[keyIndex[0]])}|${String(v[keyIndex[1]])}`;
          });
          expect(new Set(keys).size).toBe(keys.length);
          rows.forEach((t, i) => {
            expect(o.accepted.get(keys[i])?.has(t)).toBe(true);
            expect(o.refusedOnly.has(keys[i])).toBe(false);
          });
          expect([...keys].sort()).toEqual([...o.accepted.keys()].sort());
        }
      }),
      { numRuns: 200 },
    );
  }, 120_000);
});
