import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { build } from 'esbuild';

// Writes { sources: [{ key, name, publisherPage }] } to outPath. The list is
// built by the caller's buildList, which is the app's own buildSourcesList.
export async function writeSourcesFile(outPath, registry, buildList) {
  const text = JSON.stringify({ sources: buildList(registry) }) + '\n';
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, text);
}

// The plain-node build script cannot import TypeScript, so the app's own
// buildSourcesList and the package registry are bundled in memory and loaded
// from there. This keeps one implementation and one registry.
export async function loadRegistry(root) {
  const result = await build({
    stdin: {
      contents:
        "export { buildSourcesList } from './src/sourcesList.ts';\nexport { specs } from '@aavi/sources';\n",
      resolveDir: root,
      sourcefile: 'sources-entry.ts',
      loader: 'ts',
    },
    absWorkingDir: root,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    write: false,
    outfile: 'sources-entry.mjs',
    logLevel: 'silent',
  });
  const code = result.outputFiles[0].text;
  const mod = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
  return { registry: mod.specs, buildList: mod.buildSourcesList };
}

export async function writeSourcesListFromPackage(root, outPath) {
  const { registry, buildList } = await loadRegistry(root);
  await writeSourcesFile(outPath, registry, buildList);
}
