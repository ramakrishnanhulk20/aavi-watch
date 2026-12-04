// Covers the fingerprint step in skills/onboard-city/SKILL.md: the command, the field, the length and the order.
// Does not cover whether an agent follows the step at run time.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const skill = readFileSync(new URL('../skills/onboard-city/SKILL.md', import.meta.url), 'utf8').replace(
  /\r\n/g,
  '\n',
);

describe('skills/onboard-city/SKILL.md fingerprint step', () => {
  it('names the command and the field', () => {
    expect(skill).toContain('npm run fingerprint');
    expect(skill).toContain('fieldsHash');
  });

  it('states the value is 64 characters long', () => {
    expect(skill).toContain('64 characters');
  });

  it('puts the fingerprint step before the gate step', () => {
    const fingerprint = skill.indexOf('\n3b. ');
    const gate = skill.indexOf('\n4. From `packages/sources`');
    expect(fingerprint).toBeGreaterThan(-1);
    expect(gate).toBeGreaterThan(-1);
    expect(fingerprint).toBeLessThan(gate);
    expect(skill.indexOf('npm run fingerprint')).toBeLessThan(gate);
  });
});
