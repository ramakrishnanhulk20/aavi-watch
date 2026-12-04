// Covers Property 1: argument errors print usage, return 2 and never connect.
// Does not cover file reading, the database or the credential.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseArgs } from '../src/push/args.js';
import { runWith } from './helpers/pushDoubles.js';
import { PROCESS_TEST_TIMEOUT } from './helpers/timeout.js';

const segment = fc.stringMatching(/^[a-z0-9._-]{1,12}$/);
const absolutePath = fc.array(segment, { minLength: 0, maxLength: 4 }).map((parts) => '/' + parts.join('/'));
const uidText = fc.integer({ min: 0, max: 4_294_967_295 }).map(String);

const validList = fc
  .tuple(absolutePath, uidText, fc.boolean())
  .map(([data, uid, dataFirst]) =>
    dataFirst ? ['--data', data, '--owner-uid', uid] : ['--owner-uid', uid, '--data', data],
  );

const relativePath = fc.oneof(
  segment,
  fc.array(segment, { minLength: 1, maxLength: 3 }).map((p) => p.join('/')),
  fc.constant(''),
  fc.constant('./data'),
);

const brokenList = fc.oneof(
  // wrong length
  fc.array(fc.string({ maxLength: 8 }), { maxLength: 3 }),
  fc.array(fc.string({ maxLength: 8 }), { minLength: 5, maxLength: 8 }),
  // unknown flag
  fc.tuple(absolutePath, uidText, fc.constantFrom('--dir', '--uid', '-d', 'data', '--DATA', '')).map(
    ([data, uid, flag]) => [flag, data, '--owner-uid', uid],
  ),
  // repeated flag
  fc.tuple(absolutePath, absolutePath).map(([a, b]) => ['--data', a, '--data', b]),
  fc.tuple(uidText, uidText).map(([a, b]) => ['--owner-uid', a, '--owner-uid', b]),
  // relative or empty data path
  fc.tuple(relativePath, uidText).map(([data, uid]) => ['--data', data, '--owner-uid', uid]),
  // NUL byte in the path
  fc.tuple(absolutePath, uidText).map(([data, uid]) => ['--data', data + '\0x', '--owner-uid', uid]),
  // uid that is not plain digits
  fc
    .tuple(
      absolutePath,
      fc.oneof(
        fc.constantFrom('', '-1', '+1', '1.5', '1e3', ' 1', '1 ', 'abc', '0x10', '१२'),
        fc.stringMatching(/^[a-z]{1,6}$/),
      ),
    )
    .map(([data, uid]) => ['--data', data, '--owner-uid', uid]),
  // uid above the 32-bit range
  fc
    .bigInt({ min: 4_294_967_296n, max: 10n ** 30n })
    .map((n) => ['--data', '/d', '--owner-uid', n.toString()]),
);

describe('census-push arguments', () => {
  /**
   * Property 1: Usage errors
   * **Validates: Requirements 3.1, 3.2, 3.3, 3.4**
   */
  it('accepts every valid list and refuses every broken one with a usage line', async () => {
    fc.assert(
      fc.property(validList, (argv) => {
        const args = parseArgs(argv);
        expect(args).not.toBeNull();
        expect(args?.data).toBe(argv[argv.indexOf('--data') + 1]);
        expect(args?.ownerUid).toBe(Number(argv[argv.indexOf('--owner-uid') + 1]));
      }),
      { numRuns: 200 },
    );

    await fc.assert(
      fc.asyncProperty(brokenList, async (argv) => {
        const result = await runWith({}, { argv });
        expect(result.code).toBe(2);
        expect(result.out).toEqual(['census-push: usage']);
        expect(result.configs).toHaveLength(0);
        expect(result.db.queries).toHaveLength(0);
      }),
      { numRuns: 200 },
    );
  }, PROCESS_TEST_TIMEOUT);

  describe('fixed cases', () => {
    it.each([
      [[]],
      [['--data', '/d']],
      [['--data', '/d', '--owner-uid']],
      [['--data', 'rel', '--owner-uid', '1']],
      [['--data', '/d', '--owner-uid', '-1']],
      [['--data', '/d', '--owner-uid', '1', 'extra']],
      [['--data', '/d', '--data', '/e']],
    ])('refuses %j', async (argv) => {
      const result = await runWith({}, { argv });
      expect(result.code).toBe(2);
      expect(result.out).toEqual(['census-push: usage']);
      expect(result.configs).toHaveLength(0);
    });

    it('accepts both orders', () => {
      expect(parseArgs(['--data', '/srv/d', '--owner-uid', '0'])).toEqual({ data: '/srv/d', ownerUid: 0 });
      expect(parseArgs(['--owner-uid', '996', '--data', '/srv/d'])).toEqual({ data: '/srv/d', ownerUid: 996 });
    });
  });
});
