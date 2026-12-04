// Property 10: no output line and no data/ write carries an injected street address.
// Addresses are injected only where the design never carries one. Validates: Requirements 2.5, 3.6, 5.8, 12.10.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { FieldInfo, SourceSpec } from '@aavi/sources';
import { run, formatSummary, type CensusResult, type Deps, type Files } from '../src/run.js';
import { fieldLine } from '../src/fields.js';
import { setFlag } from '../src/flags.js';
import { buildSourcesList, writeSourcesList } from '../src/sourcesList.js';
import { makeDeps, makeFakeRegistry, genResult } from './helpers/doubles.js';
import { PROCESS_TEST_TIMEOUT } from './helpers/timeout.js';

const NAMES = ['Maple', 'Elm', 'Oak', 'Cedar', 'Lake', 'Pine', 'Washington'];
const SUFFIXES = ['Street', 'St', 'Ave', 'Avenue', 'Road', 'Blvd', 'Lane'];

// The unique number and name keep one address from being a substring of another value in a run.
const genAddress: fc.Arbitrary<string> = fc
  .tuple(
    fc.integer({ min: 10, max: 99999 }),
    fc.constantFrom('', 'N ', 'S ', 'E ', 'W '),
    fc.constantFrom(...NAMES),
    fc.constantFrom(...SUFFIXES),
    fc.constantFrom('', ' Apt 3', ' Unit 12B', ' #4'),
  )
  .map(([n, dir, name, suffix, unit]) => `${String(n)} ${dir}${name} ${suffix}${unit}`);

const FIELD_NAMES = ['OBJECTID', 'MATERIAL', 'INSTALLED', 'DIAMETER', 'STATUS', 'CLASS'];
const FIELD_TYPES = ['esriFieldTypeString', 'esriFieldTypeInteger', 'esriFieldTypeDate'];

const genFieldSet: fc.Arbitrary<Array<{ name: string; type: string }>> = fc.uniqueArray(
  fc.record({ name: fc.constantFrom(...FIELD_NAMES), type: fc.constantFrom(...FIELD_TYPES) }),
  { selector: (f) => f.name, minLength: 1, maxLength: 5 },
);

const genKinds = fc.constantFrom('feed-error', 'bad-json', 'transport-limit', 'bad-count', 'no-version', 'bad-spec');

type CensusMode = 'ok' | 'kind-error' | 'plain-error';
type FieldMode = 'ok' | 'failed' | 'thrown';
type FileFault = 'none' | 'append-throws' | 'write-throws' | 'size-throws';

interface Scenario {
  address: string;
  result: CensusResult;
  censusMode: CensusMode;
  kind: string;
  fieldMode: FieldMode;
  firstFields: Array<{ name: string; type: string }>;
  secondFields: Array<{ name: string; type: string }>;
  fileFault: FileFault;
  // A scenario injects, or it is a clean control run.
  inject: boolean;
}

const genScenario: fc.Arbitrary<Scenario> = fc.record({
  address: genAddress,
  result: genResult,
  censusMode: fc.constantFrom<CensusMode>('ok', 'ok', 'kind-error', 'plain-error'),
  kind: genKinds,
  fieldMode: fc.constantFrom<FieldMode>('ok', 'ok', 'ok', 'failed', 'thrown'),
  firstFields: genFieldSet,
  secondFields: genFieldSet,
  fileFault: fc.constantFrom<FileFault>('none', 'none', 'none', 'append-throws', 'write-throws', 'size-throws'),
  inject: fc.boolean(),
});

interface Capture {
  files: Files;
  writes: string[];
  contents: Map<string, string>;
}

// Records every text handed to append or write, and the final text of every file.
function captureFiles(fault: FileFault, address: string): Capture {
  const contents = new Map<string, string>();
  const writes: string[] = [];
  const boom = (): Error => new Error(`disk failure at ${address}`);
  const files: Files = {
    async makeDataFolder() {},
    async size(path) {
      if (fault === 'size-throws') throw boom();
      const text = contents.get(path);
      return text === undefined ? null : Buffer.byteLength(text, 'utf8');
    },
    async append(path, text) {
      if (fault === 'append-throws') throw boom();
      writes.push(text);
      contents.set(path, (contents.get(path) ?? '') + text);
      return Buffer.byteLength(text, 'utf8');
    },
    async truncate(path, size) {
      const bytes = Buffer.from(contents.get(path) ?? '', 'utf8').subarray(0, size);
      contents.set(path, bytes.toString('utf8'));
    },
    async remove(path) {
      contents.delete(path);
    },
    async read(path) {
      return contents.get(path) ?? null;
    },
    async write(path, text) {
      if (fault === 'write-throws') throw boom();
      writes.push(text);
      contents.set(path, text);
    },
  };
  return { files, writes, contents };
}

function everything(out: string[], cap: Capture): string {
  return [...out, ...cap.writes, ...cap.contents.values()].join('\n');
}

describe('Property 10: no output or write contains an injected address', () => {
  it('holds for the real run() over two days of inputs', async () => {
    await fc.assert(
      fc.asyncProperty(genScenario, async (s) => {
        const a = s.inject ? s.address : '';
        const cap = captureFiles(s.fileFault, s.address);
        const out: string[] = [];

        const censusFn: Deps['census'] = async () => {
          if (s.censusMode === 'ok') {
            return { ...s.result, address: a, nested: { street: a }, note: a } as unknown as CensusResult;
          }
          if (s.censusMode === 'kind-error') {
            throw Object.assign(new Error(`failed for ${a}`), { kind: s.kind, url: `https://x.test/q?addr=${a}`, stack: a });
          }
          throw new Error(`failed for ${a} at https://x.test/q?addr=${a}`);
        };

        let day = 0;
        const queryFieldList: Deps['queryFieldList'] = async () => {
          const set = day === 0 ? s.firstFields : s.secondFields;
          if (s.fieldMode === 'thrown') throw new Error(`fields failed for ${a}`);
          if (s.fieldMode === 'failed') return { kind: 'failed', reason: `bad ${a}` } as never;
          // Names and types are stored by design. Other properties of a field are not.
          return {
            kind: 'fields',
            fields: set.map((f) => ({ ...f, alias: a, domain: { owner: a } })) as unknown as FieldInfo[],
          };
        };

        const registry = makeFakeRegistry([
          { key: 'detroit', name: 'Detroit', publisherPage: 'https://example.test/detroit' },
          { key: 'flint', name: 'Flint', publisherPage: 'https://example.test/flint' },
        ]);
        const deps = {
          ...makeDeps({ census: censusFn, registry, appFolder: '/app', out: (l) => out.push(l), files: cap.files }),
          queryFieldList,
        };
        // An extra property on a spec is not a source name.
        for (const spec of registry.values()) (spec as unknown as Record<string, unknown>).address = a;

        await run(deps);
        day = 1;
        await run(deps);

        if (s.inject) expect(everything(out, cap)).not.toContain(s.address);
        for (const line of out) expect(line.length).toBeLessThanOrEqual(200);
      }),
      { numRuns: 200 },
    );
  }, PROCESS_TEST_TIMEOUT);

  it('holds for formatSummary, fieldLine, setFlag and the sources list taken alone', async () => {
    await fc.assert(
      fc.asyncProperty(genAddress, genResult, genFieldSet, async (address, result, fields) => {
        const polluted = { ...result, address, deep: { street: address } } as unknown as CensusResult;
        expect(formatSummary(polluted)).not.toContain(address);

        const withExtras = fields.map((f) => ({ ...f, alias: address }));
        const line = await fieldLine('detroit', {}, {
          queryFieldList: async () => ({ kind: 'fields', fields: withExtras }),
        });
        expect(JSON.stringify(line)).not.toContain(address);

        const thrown = await fieldLine('detroit', {}, {
          queryFieldList: async () => {
            throw new Error(`bad ${address}`);
          },
        });
        expect(JSON.stringify(thrown)).not.toContain(address);

        const cap = captureFiles('none', address);
        await setFlag(cap.files, '/app/data/flags.json', 'detroit', {
          since: '2025-01-01T00:00:00.000Z',
          oldHash: 'a',
          newHash: 'b',
          added: fields.map((f) => f.name),
          removed: [],
          changedTypes: [],
        });
        expect([...cap.contents.values()].join('\n')).not.toContain(address);

        const registry = makeFakeRegistry([{ key: 'detroit', name: 'Detroit', publisherPage: 'https://example.test/d' }]);
        for (const spec of registry.values()) (spec as unknown as Record<string, unknown>).address = address;
        const out: string[] = [];
        const listCap = captureFiles('append-throws', address);
        await writeSourcesList(listCap.files, '/app/data/sources.json', buildSourcesList(registry as ReadonlyMap<string, SourceSpec>), (l) => out.push(l));
        const okCap = captureFiles('none', address);
        await writeSourcesList(okCap.files, '/app/data/sources.json', buildSourcesList(registry), (l) => out.push(l));
        expect([...out, ...okCap.writes].join('\n')).not.toContain(address);
      }),
      { numRuns: 100 },
    );
  });
});
