import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const buildOptions = {
  absWorkingDir: dirname(fileURLToPath(import.meta.url)),
  entryPoints: ['src/census.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  sourcemap: false,
  splitting: false,
  legalComments: 'none',
  logLevel: 'silent',
};
