import eslint from '@eslint/js';
import stylistic from '@stylistic/eslint-plugin';
import simpleImportSort from 'eslint-plugin-simple-import-sort';
import tseslint from 'typescript-eslint';

import { restrictedCryptoImports, sharedRules } from '../../eslint.shared.mjs';

export default tseslint.config([
  {
    name: 'app/files-to-lint',
    files: ['**/*.{ts,mts,tsx,js,mjs}'],
  },
  {
    name: 'app/files-to-ignore',
    ignores: ['**/dist/**', '**/coverage/**'],
  },
  {
    plugins: {
      '@stylistic': stylistic,
    },
  },
  eslint.configs.recommended,
  tseslint.configs.recommended,
  stylistic.configs.customize({
    semi: true,
  }),
  {
    rules: {
      ...sharedRules,
      // The wallet host injects browser APIs.
      'no-restricted-globals': ['error', 'chrome', 'browser', 'window', 'document', 'localStorage'],
      // This package is MIT and has no UI; the rest of the repository is GPL.
      'no-restricted-imports': [
        'error',
        {
          paths: restrictedCryptoImports,
          patterns: [
            {
              group: ['adena-module', 'adena-module/*', 'adena-extension', 'adena-extension/*', '**/adena-module/**', '**/adena-extension/**'],
              message: 'The MIT-licensed AI SDK must not import GPL packages from this repository.',
            },
            {
              group: ['react', 'react/*', 'react-dom', 'react-dom/*', 'react-native', 'react-native/*'],
              message: 'The AI SDK has no UI; build screens in the wallet.',
            },
          ],
        },
      ],
    },
  },
  {
    plugins: {
      'simple-import-sort': simpleImportSort,
    },
    rules: {
      'simple-import-sort/imports': 'error',
      'simple-import-sort/exports': 'error',
    },
  },
]);
