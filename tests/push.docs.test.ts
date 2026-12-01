// Covers the phrases the README census-push section and the onboard-city skill must hold.
// Does not cover whether the prose reads well or the install steps work.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('ops/README.md', () => {
  const readme = read('ops/README.md');
  const start = readme.indexOf('## Census push');

  it('has a census push section', () => {
    expect(start).toBeGreaterThan(-1);
  });

  it.each([
    'systemctl status',
    'journalctl -u',
    'db/setup.mjs --rotate',
    'no write fence',
    'freshly rotated password',
  ])('holds %s in the census push section', (phrase) => {
    expect(readme.slice(start)).toContain(phrase);
  });

  it('names the registered agent file', () => {
    expect(readme).toContain('aavi-watch--aavi-onboarder.json');
  });

  it('points getfacl at the files the install script and unit use', () => {
    const install = read('ops/census-push/install.sh');
    const service = read('ops/census-push/aavi-census-push.service');
    const dataDir = '/home/ubuntu/.kiro/crew/apps/aavi-watch/data';
    expect(install).toContain('app=/home/ubuntu/.kiro/crew/apps/aavi-watch');
    expect(service).toContain(`--data ${dataDir}`);
    expect(readme).toContain(`getfacl ${dataDir}/census.jsonl ${dataDir}/fields.jsonl`);
  });
});

describe('skills/onboard-city/SKILL.md', () => {
  const skill = read('skills/onboard-city/SKILL.md');

  it.each([
    'geocoding.geo.census.gov',
    'Public_AR_Current',
    'Current_Current',
    'stateFips',
    'placeGeoids',
    'countyGeoids',
    'cityField',
    'zipField',
  ])('holds %s', (phrase) => {
    expect(skill).toContain(phrase);
  });
});
