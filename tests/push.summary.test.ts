// Covers the capped and pending counts in the summary line, and that output holds no address.
// Does not cover the other summary fields or the real database.
import { describe, expect, it } from 'vitest';
import { MAX_ROWS, capRows } from '../src/push/pick.js';
import { summaryLine } from '../src/push/report.js';
import { SOURCE_KEYS, censusLine, fieldsLine, jsonl, lastUsableDayOffset, stampAt } from './helpers/pushDoubles.js';
import { runPosix } from './helpers/pushGen.js';

const SUMMARY = /^(census|fields)\.jsonl lines \d+ refused (0|[a-z][a-z0-9-]*=\d+(,[a-z][a-z0-9-]*=\d+)*) pending \d+ inserted \d+ existing \d+ differs \d+ capped \d+ skipped \d+$/;
const ALLOWED = [SUMMARY, /^differs [a-z][a-z0-9]{0,31} \d{4}-\d{2}-\d{2}$/, /^(census|fields)\.jsonl refused [a-z-]+$/];

const field = (line: string, name: string): number => {
  const tokens = line.split(' ');
  return Number(tokens[tokens.indexOf(name) + 1]);
};

const summaryFor = (out: string[], file: string): string => {
  const line = out.find((l) => l.startsWith(`${file} lines `));
  expect(line).toBeDefined();
  return line as string;
};

describe('capped count (Requirements 8.4, 8.5, 11.3, 18.14)', () => {
  // The registry has 10 sources and the package refuses stamps before 2026-11-17 or in the future,
  // so a real file can hold only about 10 x (days so far) distinct keys. That stays far under 2,000,
  // so the cap is tested through capRows, the function runPush calls, and through summaryLine.
  it('has too few real source and day combinations to reach the cap through a file', () => {
    const combinations = SOURCE_KEYS.length * (lastUsableDayOffset() + 1);
    expect(combinations).toBeLessThan(MAX_ROWS + 1);
  });

  it('keeps the latest 2,000 days and counts the rest as capped', () => {
    const sources = SOURCE_KEYS;
    const rows: { source: string; day: string }[] = [];
    for (let d = 0; d < 250; d += 1) {
      const day = new Date(Date.UTC(2026, 10, 17 + d)).toISOString().slice(0, 10);
      for (const source of sources) rows.push({ source, day });
    }
    expect(rows.length).toBe(2_500);
    const { kept, capped } = capRows(rows, (r) => r);
    expect(kept).toHaveLength(MAX_ROWS);
    expect(capped).toBe(500);
    const oldestKept = kept.map((r) => r.day).sort()[0];
    const keptKeys = new Set(kept.map((r) => `${r.source}|${r.day}`));
    for (const r of rows) {
      if (!keptKeys.has(`${r.source}|${r.day}`)) expect(r.day <= oldestKept).toBe(true);
    }
    expect(capped).toBe(rows.length - kept.length);
    const line = summaryLine('census.jsonl', { lines: 2_500, refused: {}, pending: 0, inserted: 2_000, existing: 0, differs: 0, capped, skippedBytes: 0 });
    expect(line).toMatch(SUMMARY);
    expect(field(line, 'capped')).toBe(500);
  });

  it('shows capped 0 and no drop for a file under the cap', async () => {
    const lines = Array.from({ length: 5 }, (_, d) => censusLine({ source: SOURCE_KEYS[0], takenAt: stampAt(d) }));
    const run = await runPosix({ census: jsonl(lines), fields: jsonl([fieldsLine()]) });
    const line = summaryFor(run.out, 'census.jsonl');
    expect(field(line, 'capped')).toBe(0);
    expect(field(line, 'inserted')).toBe(5);
  });
});

describe('pending count (Requirements 8.6, 18.14)', () => {
  it('shows pending 1 when the file ends with no newline, and leaves that line unread', async () => {
    const body = jsonl([censusLine({ takenAt: stampAt(0) }), censusLine({ takenAt: stampAt(1) })], false);
    const run = await runPosix({ census: body, fields: jsonl([fieldsLine()]) });
    const line = summaryFor(run.out, 'census.jsonl');
    expect(line).toContain(' pending 1 ');
    expect(field(line, 'lines')).toBe(1);
    expect(field(line, 'inserted')).toBe(1);
  });

  it('shows pending 0 when every line ends with a newline', async () => {
    const run = await runPosix({ census: jsonl([censusLine()]), fields: jsonl([fieldsLine()], true) });
    expect(summaryFor(run.out, 'census.jsonl')).toContain(' pending 0 ');
    expect(summaryFor(run.out, 'fields.jsonl')).toContain(' pending 0 ');
  });
});

describe('clean log lines (Requirements 11.3, 18.14)', () => {
  it('prints no address, coordinate or raw city value, even when the file holds them', async () => {
    const address = '1600 Pennsylvania Ave NW';
    const city = 'Springfield-Marker';
    const coords = '38.8977,-77.0365';
    const bad = JSON.stringify({ source: SOURCE_KEYS[0], takenAt: stampAt(0), address, city, lat: 38.8977, lon: -77.0365 });
    const good = JSON.parse(censusLine({ takenAt: stampAt(1) })) as Record<string, unknown>;
    good.address = address;
    good.city = city;
    const census = jsonl([bad, JSON.stringify(good), censusLine({ takenAt: stampAt(2) }), `{"address":"${address}","c":"${coords}"`], false);
    const run = await runPosix({ census, fields: jsonl([fieldsLine()]) });
    const all = [...run.out, ...run.stdout, ...run.stderr].join('\n');
    for (const secret of [address, city, coords, '38.8977', '77.0365', 'Pennsylvania']) {
      expect(all).not.toContain(secret);
    }
    expect(run.out.length).toBeGreaterThan(0);
    for (const line of run.out) expect(ALLOWED.some((re) => re.test(line))).toBe(true);
  });
});
