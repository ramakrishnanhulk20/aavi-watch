import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';

const REQUIRED_EXPORTS = ['fieldFingerprint', 'fingerprintFields'];

// Hash first: a tarball that fails it is never unpacked or run.
export async function verifyVendor(check, read, load) {
  let bytes;
  try {
    bytes = await read(check.tarballPath);
  } catch {
    return { ok: false, kind: 'hash' };
  }
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== check.expectedSha256.toLowerCase()) return { ok: false, kind: 'hash' };
  try {
    const mod = await load(bytes);
    for (const name of REQUIRED_EXPORTS) {
      if (typeof mod[name] !== 'function') return { ok: false, kind: 'export' };
    }
  } catch {
    return { ok: false, kind: 'export' };
  }
  return { ok: true };
}

// io.point runs only after both checks pass, so a failed check leaves package.json alone.
export async function verifyAndPoint(check, io) {
  const outcome = await verifyVendor(check, io.readFile, io.importTarball);
  if (outcome.ok) await io.point(await io.readFile(check.tarballPath));
  return outcome;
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
