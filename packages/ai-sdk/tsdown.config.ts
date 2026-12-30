import { defineConfig } from 'tsdown';

export default defineConfig(({ watch }) => ({
  entry: ['./src/index.ts'],
  format: ['esm', 'cjs'],
  platform: 'neutral',
  target: 'es2020',
  outDir: './dist',
  sourcemap: true,
  dts: true,
  // The extension's own watch build reads dist/ and would fail on a half-emptied directory.
  clean: !watch,
}));
