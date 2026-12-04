import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';

// The census code calls these three. A package without any of them would build and then fail on the server.
const REQUIRED_EXPORTS = [
  ['fieldFingerprint', 'function'],
  ['countDrops', 'function'],
  ['FINGERPRINT_SCHEME', 'string'],
];

// Throws Error('export') unless every required export is present with its type.
export function checkExports(mod) {
  for (const [name, type] of REQUIRED_EXPORTS) {
    let value;
    try {
      value = mod[name];
    } catch {
      throw new Error('export');
    }
    if (typeof value !== type) throw new Error('export');
  }
}

// Hash first: a tarball that fails it is never unpacked or run. The comparison is exact, so an
// expected value in another case or with spaces is a mismatch, never a match.
// Throws Error('hash') or Error('export'). Writes nothing outside a temporary folder it removes.
export async function verifyVendor(tarballPath, expectedSha256) {
  let bytes;
  try {
    bytes = await readFile(tarballPath);
  } catch {
    throw new Error('hash');
  }
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (typeof expectedSha256 !== 'string' || actual !== expectedSha256) throw new Error('hash');
  let mod;
  try {
    mod = await importTarball(bytes);
  } catch {
    throw new Error('export');
  }
  checkExports(mod);
}

function readTar(tar) {
  const entries = [];
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const text = (from, to) => header.toString('utf8', from, to).replace(/\0.*$/s, '');
    const prefix = text(345, 500);
    const name = prefix ? `${prefix}/${text(0, 100)}` : text(0, 100);
    const size = parseInt(text(124, 136).trim() || '0', 8);
    const type = text(156, 157);
    const start = offset + 512;
    if (type === '0' || type === '') entries.push({ name, data: tar.subarray(start, start + size) });
    offset = start + Math.ceil(size / 512) * 512;
  }
  return entries;
}

// The package is unpacked into a temporary folder only because Node can import from disk alone.
export async function importTarball(bytes) {
  const dir = await mkdtemp(join(tmpdir(), 'vendor-check-'));
  try {
    const base = resolve(dir);
    for (const { name, data } of readTar(gunzipSync(bytes))) {
      if (!name.startsWith('package/')) continue;
      const target = resolve(base, name.slice('package/'.length));
      if (!target.startsWith(base + sep)) continue;
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, data);
    }
    const manifest = JSON.parse(await readFile(join(base, 'package.json'), 'utf8'));
    return await import(pathToFileURL(join(base, manifest.main)).href);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function pointPackage(text, vendor) {
  const next = text.replace(
    /("@aavi\/sources"\s*:\s*)"file:[^"]*"/,
    `$1"file:${vendor.file}"`,
  );
  if (next === text && !text.includes(`"file:${vendor.file}"`)) throw new Error('shape');
  return next;
}

export function pointLockfile(text, vendor, bytes) {
  const lock = JSON.parse(text);
  const root = lock.packages?.[''];
  const entry = lock.packages?.['node_modules/@aavi/sources'];
  if (!root?.dependencies || !entry) throw new Error('shape');
  root.dependencies['@aavi/sources'] = `file:${vendor.file}`;
  entry.version = vendor.version;
  entry.resolved = `file:${vendor.file}`;
  entry.integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
  return `${JSON.stringify(lock, null, 2)}\n`;
}
