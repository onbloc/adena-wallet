import { defineConfig } from 'tsdown';

export default defineConfig(({ watch }) => ({
  entry: ['./src/index.ts'],
  format: ['esm', 'cjs'],
  // Published for both dApps (browser) and Node consumers.
  platform: 'neutral',
  target: 'es2020',
  outDir: './dist',
  sourcemap: true,
  dts: true,
  // Keep the previous output in place while watching: the extension's own watch
  // build reads dist/ and would fail on a half-emptied directory.
  clean: !watch,
}));
