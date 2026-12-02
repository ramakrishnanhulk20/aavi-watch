// Covers the phrases the census push section of ops/README.md must hold after the 0.5.0 hardening.
// Does not cover whether the prose reads well.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const readme = readFileSync(new URL('../ops/README.md', import.meta.url), 'utf8');
const section = readme.slice(readme.indexOf('## Census push'));

describe('ops/README.md census push section', () => {
  it('has the section', () => {
    expect(readme.indexOf('## Census push')).toBeGreaterThan(-1);
  });

  it.each([
    ['read access on census.jsonl only', 'read access on `census.jsonl` and `fields.jsonl` only'],
    ['root-owned folder rule', 'owned by root'],
    ['link refusal', 'refuses to run if a link'],
    ['later-ok marker', 'later-ok'],
    ['tail window size', '8 MB'],
    ['skipped bytes count', 'skipped <n>'],
    ['unknown-source code', 'unknown-source'],
    ['constraint code', 'constraint'],
    ['db-error code', 'db-error'],
  ])('states the %s', (_name, phrase) => {
    expect(section).toContain(phrase);
  });

  it('no longer claims a default access rule on the data folder', () => {
    expect(section).not.toMatch(/default ACL/i);
  });

  it('holds no em-dash', () => {
    expect(readme).not.toContain('\u2014');
  });
});
