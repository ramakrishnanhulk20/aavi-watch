import { defineConfig } from 'vite';

// Crew supplies these modules at load time. Bundling a second copy of React
// would break hooks, so they stay as bare imports and are never installed here.
const externals = [
  'react',
  'react-dom',
  'react/jsx-runtime',
  '@kirocrew/app-sdk',
  '@kirocrew/app-sdk/ui',
  'lucide-react',
];

export default defineConfig({
  build: {
    lib: {
      entry: 'src/index.tsx',
      formats: ['es'],
      fileName: () => 'index.mjs',
    },
    outDir: 'dist',
    emptyOutDir: true,
    rolldownOptions: {
      external: externals,
    },
  },
});
