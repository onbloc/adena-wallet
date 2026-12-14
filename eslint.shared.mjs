// Rules every package lints with, on top of eslint recommended,
// typescript-eslint recommended and @stylistic customize({ semi: true }).
// Plain objects only: pnpm does not hoist the plugins to the root.
// Node's crypto bundles as an empty module in the extension; use @noble/* or Web Crypto.
export const restrictedCryptoImports = ['crypto', 'node:crypto', '@cosmjs/crypto'].map(name => ({
  name,
  message: 'Use @noble/* (or Web Crypto) instead.',
}));

export const sharedRules = {
  '@stylistic/object-curly-newline': ['error', { multiline: true, consistent: true }],
  '@stylistic/object-property-newline': ['error', { allowAllPropertiesOnSameLine: true }],
  '@stylistic/quote-props': ['error', 'as-needed'],
  '@typescript-eslint/no-explicit-any': 'warn',
  '@typescript-eslint/no-namespace': 'off',
  '@typescript-eslint/no-empty-interface': 'off',
  '@typescript-eslint/no-empty-object-type': 'off',
  '@typescript-eslint/explicit-function-return-type': 'warn',
  '@typescript-eslint/no-unused-expressions': 'warn',
  'no-useless-assignment': 'warn',
  'no-restricted-imports': ['error', { paths: restrictedCryptoImports }],
  '@typescript-eslint/no-unused-vars': [
    'error',
    {
      argsIgnorePattern: '^_',
      varsIgnorePattern: '^_',
      caughtErrorsIgnorePattern: '^_',
    },
  ],
  'max-lines': [
    'warn',
    {
      max: 700,
      skipBlankLines: true,
      skipComments: true,
    },
  ],
  'max-lines-per-function': [
    'warn',
    {
      max: 500,
      skipBlankLines: true,
      skipComments: true,
    },
  ],
};
