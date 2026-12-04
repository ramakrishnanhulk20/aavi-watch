import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, formatMessages } from 'esbuild';
import { buildOptions, pushBuildOptions } from '../build-options.mjs';
import { pointLockfile, pointPackage, verifyVendor } from './verify-vendor.mjs';
import { writeSourcesListFromPackage } from './write-sources-list.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const targets = [
  { options: buildOptions, outfile: join(root, 'dist', 'census.mjs') },
  { options: pushBuildOptions, outfile: join(root, 'dist', 'census-push.mjs') },
];

async function printMessages(messages) {
  const lines = await formatMessages(messages, { kind: 'error', color: false });
  console.error(lines.join('\n'));
}

async function pointFiles(vendor, bytes) {
  const edits = [
    ['package.json', (text) => pointPackage(text, vendor)],
    ['package-lock.json', (text) => pointLockfile(text, vendor, bytes)],
  ];
  for (const [name, edit] of edits) {
    const path = join(root, name);
    const before = await readFile(path, 'utf8');
    const after = edit(before);
    if (after !== before) await writeFile(path, after);
  }
}
try {
  const vendor = JSON.parse(await readFile(join(root, 'scripts', 'vendor.json'), 'utf8'));
  const tarballPath = join(root, vendor.file);
  try {
    await verifyVendor(tarballPath, vendor.sha256);
  } catch (error) {
    const kind = error instanceof Error && (error.message === 'hash' || error.message === 'export') ? error.message : 'unexpected';
    console.error('build: fail ' + kind);
    process.exit(1);
  }
  // The lockfile integrity is taken from these bytes, so they must be the bytes that passed the check.
  const bytes = await readFile(tarballPath);
  if (createHash('sha256').update(bytes).digest('hex') !== vendor.sha256) {
    console.error('build: fail hash');
    process.exit(1);
  }
  await pointFiles(vendor, bytes);
  // Nothing is written until both builds succeed, so a failure leaves both outputs as they were.
  const outputs = [];
  for (const { options, outfile } of targets) {
    const result = await build({ ...options, write: false, outfile });
    if (result.errors.length > 0) {
      await printMessages(result.errors);
      process.exit(1);
    }
    if (result.outputFiles.length !== 1) {
      console.error(`build error: expected 1 output file, got ${result.outputFiles.length}`);
      process.exit(1);
    }
    outputs.push({ outfile, contents: result.outputFiles[0].contents });
  }
  for (const { outfile, contents } of outputs) {
    await mkdir(dirname(outfile), { recursive: true });
    await writeFile(outfile, contents);
  }
  await writeSourcesListFromPackage(root, join(root, 'dist', 'sources.json'));
} catch (error) {
  if (error && Array.isArray(error.errors) && error.errors.length > 0) {
    await printMessages(error.errors);
  } else {
    console.error(`build error: ${error && error.message ? error.message : String(error)}`);
  }
  process.exit(1);
}
