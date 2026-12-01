import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export type Browser = 'chrome' | 'firefox';

const root = import.meta.dirname;
const readJson = (file: string): Record<string, unknown> =>
  JSON.parse(readFileSync(resolve(root, file), 'utf8'));

// Chrome-only side panel keys; Firefox uses `sidebar_action` from its delta instead.
const CHROME_ONLY_KEYS = ['side_panel'];
const CHROME_ONLY_PERMISSIONS = ['sidePanel'];

const withoutChromeOnlyKeys = (manifest: Record<string, unknown>): Record<string, unknown> => {
  const result = Object.fromEntries(
    Object.entries(manifest).filter(([key]) => !CHROME_ONLY_KEYS.includes(key)),
  );
  if (Array.isArray(result.permissions)) {
    result.permissions = result.permissions.filter(
      (permission: string) => !CHROME_ONLY_PERMISSIONS.includes(permission),
    );
  }
  return result;
};

/**
 * Source manifest handed to crx(). Firefox gets `manifest.json` plus the keys in
 * `manifest.firefox.json`, a delta rather than a full copy, so a key added to
 * the base can never silently miss the Firefox build. Shallow merge: a delta key
 * replaces the base wholesale, which is what `background` needs.
 */
export const buildManifest = (browser: Browser): Record<string, unknown> => ({
  ...(browser === 'firefox'
    ? { ...withoutChromeOnlyKeys(readJson('manifest.json')), ...readJson('manifest.firefox.json') }
    : readJson('manifest.json')),
  // Keep the packaged manifest version in sync with the extension package.
  version: (readJson('package.json') as { version: string }).version,
});
