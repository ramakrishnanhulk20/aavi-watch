// Covers the vendored package check: hash first, export second, no write on a failure.
// Does not cover the esbuild step, which tests/build.test.ts owns.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { importTarball, pointLockfile, verifyAndPoint, verifyVendor } from '../scripts/verify-vendor.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const goodModule = { fieldFingerprint: () => '', fingerprintFields: () => '' };

describe('verifyVendor', () => {
  /** **Validates: Requirements 1.1, 1.2** */
  it('refuses any hash that is not the buffer hash and never writes', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uint8Array({ maxLength: 64 }),
        fc.stringMatching(/^[0-9a-f]{64}$/),
        async (bytes, wrong) => {
          const buf = Buffer.from(bytes);
          fc.pre(wrong !== sha(buf));
          let writes = 0;
          const io = {
            readFile: async () => buf,
            importTarball: async () => goodModule,
            point: async () => {
              writes += 1;
            },
          };
          const check = { tarballPath: 'x.tgz', expectedSha256: wrong };
          expect(await verifyVendor(check, io.readFile, io.importTarball)).toEqual({ ok: false, kind: 'hash' });
          expect(await verifyAndPoint(check, io)).toEqual({ ok: false, kind: 'hash' });
          expect(writes).toBe(0);
        },
      ),
    );
  });

  // Feature: vendor-0-11-2, Property 1: A failed vendor check never repoints the package
  /** **Validates: Requirements 1.3, 1.4** */
  it('refuses a package missing either export and never writes', async () => {
    const missing = fc.constantFrom<Record<string, unknown>>(
      {},
      { fingerprintFields: () => '' },
      { fieldFingerprint: () => '' },
      { fieldFingerprint: () => '', fingerprintFields: 'not a function' },
    );
    await fc.assert(
      fc.asyncProperty(fc.uint8Array({ maxLength: 64 }), missing, async (bytes, mod) => {
        const buf = Buffer.from(bytes);
        let writes = 0;
        const io = {
          readFile: async () => buf,
          importTarball: async () => mod,
          point: async () => {
            writes += 1;
          },
        };
        const check = { tarballPath: 'x.tgz', expectedSha256: sha(buf) };
        expect(await verifyVendor(check, io.readFile, io.importTarball)).toEqual({ ok: false, kind: 'export' });
        expect(await verifyAndPoint(check, io)).toEqual({ ok: false, kind: 'export' });
        expect(writes).toBe(0);
      }),
    );
  });

  /** **Validates: Requirements 1.5** */
  it('accepts a matching hash with both exports and then writes', async () => {
    const buf = Buffer.from('tarball');
    let writes = 0;
    const io = {
      readFile: async () => buf,
      importTarball: async () => goodModule,
      point: async () => {
        writes += 1;
      },
    };
    const check = { tarballPath: 'x.tgz', expectedSha256: sha(buf) };
    expect(await verifyVendor(check, io.readFile, io.importTarball)).toEqual({ ok: true });
    expect(await verifyAndPoint(check, io)).toEqual({ ok: true });
    expect(writes).toBe(1);
  });

  // Feature: vendor-0-11-2, Property 3: Lockfile integrity matches the tarball bytes
  /** **Validates: Requirements 2.2, 2.3** */
  it('sets lockfile integrity to the sha512 of the bytes and resolved to the vendor file', async () => {
    const vendor = { file: 'vendor/aavi-sources-0.11.2.tgz', version: '0.11.2', sha256: '' };
    const lockText = JSON.stringify({
      packages: {
        '': { dependencies: { '@aavi/sources': 'file:vendor/old.tgz' } },
        'node_modules/@aavi/sources': {
          version: '0.0.0',
          resolved: 'file:vendor/old.tgz',
          integrity: 'sha512-old',
        },
      },
    });
    await fc.assert(
      fc.property(fc.uint8Array({ maxLength: 256 }), (bytes) => {
        const buf = Buffer.from(bytes);
        const lock = JSON.parse(pointLockfile(lockText, vendor, buf));
        const entry = lock.packages['node_modules/@aavi/sources'];
        expect(entry.integrity).toBe(`sha512-${createHash('sha512').update(buf).digest('base64')}`);
        expect(entry.resolved).toBe(`file:${vendor.file}`);
      }),
    );
  });

  it('accepts the real vendored tarball named in scripts/vendor.json', async () => {
    const vendor = JSON.parse(await readFile(join(root, 'scripts', 'vendor.json'), 'utf8'));
    expect(vendor.version).toBe('0.11.2');
    expect(vendor.file).toBe('vendor/aavi-sources-0.11.2.tgz');
    const check = { tarballPath: join(root, vendor.file), expectedSha256: vendor.sha256 };
    expect(await verifyVendor(check, readFile, importTarball)).toEqual({ ok: true });
  }, 30_000);
});
