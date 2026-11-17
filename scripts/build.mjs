import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, formatMessages } from 'esbuild';
import { buildOptions } from '../build-options.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const outfile = join(root, 'dist', 'census.mjs');

async function printMessages(messages) {
  const lines = await formatMessages(messages, { kind: 'error', color: false });
  console.error(lines.join('\n'));
}

try {
  const result = await build({ ...buildOptions, write: false, outfile });
  if (result.errors.length > 0) {
    await printMessages(result.errors);
    process.exit(1);
  }
  if (result.outputFiles.length !== 1) {
    console.error(`build error: expected 1 output file, got ${result.outputFiles.length}`);
    process.exit(1);
  }
  await mkdir(dirname(outfile), { recursive: true });
  await writeFile(outfile, result.outputFiles[0].contents);
} catch (error) {
  if (error && Array.isArray(error.errors) && error.errors.length > 0) {
    await printMessages(error.errors);
  } else {
    console.error(`build error: ${error && error.message ? error.message : String(error)}`);
  }
  process.exit(1);
}
