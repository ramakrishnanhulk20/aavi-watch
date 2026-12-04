// Covers the vendored package check: hash first, then the three exports, and a build that stops with
// no file changed when either check fails. Does not cover the esbuild step, which tests/build.test.ts owns,
// or what the package's functions return.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkExports, pointLockfile, verifyVendor } from '../scripts/verify-vendor.mjs';
import { PROCESS_TEST_TIMEOUT } from './helpers/timeout.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

// The verifier's own reader takes the name, size and type of each entry, so these fields are all a fixture needs.
function tarEntry(name: string, data: Buffer): Buffer {
  const header = Buffer.alloc(512);
  header.write(name, 0, 'utf8');
  header.write('0000644\0', 100);
  header.write(data.length.toString(8).padStart(11, '0') + '\0', 124);
  header.write('0', 156);
  header.write('ustar\0', 257);
  return Buffer.concat([header, data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
}

function tarball(index: string): Buffer {
  const manifest = JSON.stringify({ name: '@aavi/sources', version: '9.9.9', type: 'module', main: 'index.js' });
  return gzipSync(
    Buffer.concat([
      tarEntry('package/package.json', Buffer.from(manifest)),
      tarEntry('package/index.js', Buffer.from(index)),
      Buffer.alloc(1024),
    ]),
  );
}

const ALL_THREE =
  "export function fieldFingerprint() { return ''; }\nexport function countDrops() { return []; }\nexport const FINGERPRINT_SCHEME = 'fields-v2';\n";
const NO_COUNT_DROPS = "export function fieldFingerprint() { return ''; }\nexport const FINGERPRINT_SCHEME = 'fields-v2';\n";

async function outcome(promise: Promise<void>): Promise<string> {
  return promise.then(
    () => 'ok',
    (error: unknown) => (error instanceof Error ? error.message : 'not-an-error'),
  );
}

let dir = '';
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'vendor-verify-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('verifyVendor', () => {
  // Feature: crew-fixes-2, Property 1: Hash check gates the build
  // **Validates: Requirements 1.5, 1.6**
  it('rejects with hash exactly when the SHA-256 of the bytes differs from the expected string', async () => {
    let n = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.uint8Array({ maxLength: 64 }),
        fc.oneof(fc.constant<string | null>(null), fc.stringMatching(/^[0-9a-f]{64}$/), fc.string({ maxLength: 70 })),
        fc.boolean(),
        async (bytes, other, upper) => {
          const path = join(dir, `p1-${String((n += 1))}.tgz`);
          await writeFile(path, bytes);
          const actual = sha(bytes);
          const expected = other ?? (upper ? actual.toUpperCase() : actual);
          const got = await outcome(verifyVendor(path, expected));
          expect(got === 'hash').toBe(expected !== actual);
          expect(await readFile(path)).toEqual(Buffer.from(bytes));
        },
      ),
      { numRuns: 100 },
    );
  }, PROCESS_TEST_TIMEOUT);

  it('rejects a missing tarball with hash', async () => {
    expect(await outcome(verifyVendor(join(dir, 'absent.tgz'), sha(Buffer.alloc(0))))).toBe('hash');
  }, PROCESS_TEST_TIMEOUT);

  // **Validates: Requirements 1.7, 1.8**
  it('rejects a tarball that lacks countDrops with export, and accepts one with all three exports', async () => {
    const missing = tarball(NO_COUNT_DROPS);
    const full = tarball(ALL_THREE);
    await writeFile(join(dir, 'missing.tgz'), missing);
    await writeFile(join(dir, 'full.tgz'), full);
    expect(await outcome(verifyVendor(join(dir, 'missing.tgz'), sha(missing)))).toBe('export');
    expect(await outcome(verifyVendor(join(dir, 'full.tgz'), sha(full)))).toBe('ok');
  }, PROCESS_TEST_TIMEOUT);

  it('accepts the real vendored tarball named in scripts/vendor.json', async () => {
    const vendor = JSON.parse(await readFile(join(root, 'scripts', 'vendor.json'), 'utf8')) as Record<string, string>;
    expect(vendor.version).toBe('0.12.0');
    expect(vendor.file).toBe('vendor/aavi-sources-0.12.0.tgz');
    expect(await outcome(verifyVendor(join(root, vendor.file as string), vendor.sha256 as string))).toBe('ok');
  }, PROCESS_TEST_TIMEOUT);
}, PROCESS_TEST_TIMEOUT);

describe('checkExports', () => {
  const value = fc.oneof(
    fc.constant(undefined),
    fc.constant(null),
    fc.constant(() => ''),
    fc.string(),
    fc.integer(),
    fc.constant({}),
  );

  // Feature: crew-fixes-2, Property 2: Export check gates the build
  // **Validates: Requirements 1.7, 1.8**
  it('passes only when fieldFingerprint and countDrops are functions and FINGERPRINT_SCHEME is a string', () => {
    fc.assert(
      fc.property(value, value, value, fc.boolean(), (fieldFingerprint, countDrops, scheme, withExtra) => {
        const mod: Record<string, unknown> = { fieldFingerprint, countDrops, FINGERPRINT_SCHEME: scheme };
        if (withExtra) mod.other = 1;
        const ok =
          typeof fieldFingerprint === 'function' && typeof countDrops === 'function' && typeof scheme === 'string';
        let got = 'ok';
        try {
          checkExports(mod);
        } catch (error) {
          got = (error as Error).message;
        }
        expect(got).toBe(ok ? 'ok' : 'export');
      }),
      { numRuns: 200 },
    );
  }, PROCESS_TEST_TIMEOUT);

  it('treats a getter that throws as a missing export', () => {
    const mod = {
      fieldFingerprint: () => '',
      countDrops: () => [],
      get FINGERPRINT_SCHEME(): string {
        throw new Error('boom');
      },
    };
    expect(() => checkExports(mod)).toThrow('export');
  }, PROCESS_TEST_TIMEOUT);
}, PROCESS_TEST_TIMEOUT);

describe('the build stops on a failed vendor check', () => {
  async function runBuild(tgz: Buffer, expected: string): Promise<{ code: number | null; stderr: string; same: boolean }> {
    const work = await mkdtemp(join(tmpdir(), 'vendor-build-'));
    try {
      await cp(join(root, 'scripts'), join(work, 'scripts'), { recursive: true });
      await cp(join(root, 'build-options.mjs'), join(work, 'build-options.mjs'));
      for (const name of ['package.json', 'package-lock.json']) await cp(join(root, name), join(work, name));
      await symlink(join(root, 'node_modules'), join(work, 'node_modules'), 'junction');
      await mkdir(join(work, 'vendor'));
      await mkdir(join(work, 'dist'));
      await writeFile(join(work, 'dist', 'census.mjs'), '// known bytes\n');
      await writeFile(join(work, 'vendor', 'planted.tgz'), tgz);
      await writeFile(
        join(work, 'scripts', 'vendor.json'),
        JSON.stringify({ file: 'vendor/planted.tgz', version: '9.9.9', sha256: expected }),
      );
      const watched = ['package.json', 'package-lock.json', join('dist', 'census.mjs')];
      const before = await Promise.all(watched.map((f) => readFile(join(work, f))));
      const result = spawnSync(process.execPath, [join(work, 'scripts', 'build.mjs')], { cwd: work, encoding: 'utf8' });
      const after = await Promise.all(watched.map((f) => readFile(join(work, f))));
      return { code: result.status, stderr: result.stderr, same: before.every((b, i) => b.equals(after[i] as Buffer)) };
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }

  // **Validates: Requirements 1.5, 1.6**
  it('exits 1 with hash and changes no file when the hash differs', async () => {
    const tgz = tarball(ALL_THREE);
    const got = await runBuild(tgz, sha(Buffer.from('another tarball')));
    expect(got).toEqual({ code: 1, stderr: 'build: fail hash\n', same: true });
  }, PROCESS_TEST_TIMEOUT);

  // **Validates: Requirements 1.7, 1.8**
  it('exits 1 with export and changes no file when an export is missing', async () => {
    const tgz = tarball(NO_COUNT_DROPS);
    const got = await runBuild(tgz, sha(tgz));
    expect(got).toEqual({ code: 1, stderr: 'build: fail export\n', same: true });
  }, PROCESS_TEST_TIMEOUT);
}, PROCESS_TEST_TIMEOUT);

describe('pointLockfile', () => {
  // Feature: vendor-0-11-2, Property 3: Lockfile integrity matches the tarball bytes
  // **Validates: Requirements 1.9**
  it('sets lockfile integrity to the sha512 of the bytes and resolved to the vendor file', () => {
    const vendor = { file: 'vendor/aavi-sources-0.12.0.tgz', version: '0.12.0' };
    const lockText = JSON.stringify({
      packages: {
        '': { dependencies: { '@aavi/sources': 'file:vendor/old.tgz' } },
        'node_modules/@aavi/sources': { version: '0.0.0', resolved: 'file:vendor/old.tgz', integrity: 'sha512-old' },
      },
    });
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 256 }), (bytes) => {
        const buf = Buffer.from(bytes);
        const lock = JSON.parse(pointLockfile(lockText, vendor, buf));
        const entry = lock.packages['node_modules/@aavi/sources'];
        expect(entry.integrity).toBe(`sha512-${createHash('sha512').update(buf).digest('base64')}`);
        expect(entry.resolved).toBe(`file:${vendor.file}`);
        expect(entry.version).toBe(vendor.version);
      }),
      { numRuns: 100 },
    );
  }, PROCESS_TEST_TIMEOUT);
}, PROCESS_TEST_TIMEOUT);
