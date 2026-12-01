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

// pg requires pg-native only for the native client, which the push never uses.
// An empty module keeps that call from leaving a non-built-in import in the bundle.
const stubPgNative = {
  name: 'stub-pg-native',
  setup(build) {
    build.onResolve({ filter: /^pg-native$/ }, () => ({ path: 'pg-native', namespace: 'pg-native-stub' }));
    build.onLoad({ filter: /.*/, namespace: 'pg-native-stub' }, () => ({
      contents: 'module.exports = {};',
      loader: 'js',
    }));
  },
};

// Bundled CommonJS code in pg calls require() on Node built-ins. Without this
// banner, esbuild's ESM output throws on the first such call.
export const pushBuildOptions = {
  ...buildOptions,
  entryPoints: ['src/push/main.ts'],
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  plugins: [stubPgNative],
  // Drops the bundled libraries' own comments, which are not ours to publish.
  minifyWhitespace: true,
};
