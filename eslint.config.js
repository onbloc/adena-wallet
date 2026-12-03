const { defineConfig } = require('eslint/config');
const tseslint = require('typescript-eslint');

/** A path and every file below it, whatever the number of `../` in front. */
const ban = (...names) => names.flatMap((name) => [`**/${name}`, `**/${name}/**`]);

/**
 * Each module is imported through its index, not through its inner files. Only the files one
 * level down are matched, so a module's `testing/` helpers stay importable by tests.
 */
const deepImports = [
  [
    ['**/agent/*', '**/agent/wallet/*', '**/llm/core/*', '**/llm/remote/*', '**/llm/device/*', '**/harness/core/*', '**/harness/mcp/*', '!**/testing'],
    'Import a module through its index (e.g. ../agent), not its inner files.',
  ],
];

/** `no-restricted-imports`: the deep-import rule plus one group per [paths, message] pair. */
const restrict = (...groups) => ({
  'no-restricted-imports': [
    'error',
    { patterns: [...deepImports, ...groups].map(([group, message]) => ({ group, message })) },
  ],
});

const llmBan = [ban('harness', 'agent', 'mock'), 'llm must not depend on harness, agent or mock.'];
const harnessBan = [ban('llm', 'agent', 'mock'), 'harness must not depend on llm, agent or mock.'];
// The device runtime is the only module that may use React Native; everything else stays portable.
const deviceBan = [ban('device'), 'Only native entries may use llm/device.'];
const nativeBan = [
  ['react', 'react-native', '@react-native-ai/*', 'llama.rn', 'react-native-blob-util'],
  'Only llm/device may import React Native or llama.rn.',
];

module.exports = defineConfig([
  { ignores: ['dist/**', 'node_modules/**'] },
  tseslint.configs.recommended,
  {
    // Node-run config and build files.
    files: ['*.js', 'scripts/**'],
    languageOptions: { globals: { require: 'readonly', module: 'writable', process: 'readonly', console: 'readonly' } },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    // A leading underscore marks an intentionally unused binding.
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true }],
    },
  },
  // Libraries use public module indexes; the mock testbed (CLI, scenarios, wallet) consumes them.
  //   mock -> agent, llm, harness     agent -> llm/core, harness
  //   nothing outside src/mock imports it, tests included; each library tests itself with its
  //   own fakes (agent/testing, harness/mcp/testing)
  { files: ['src/**'], rules: restrict() },
  { files: ['src/llm/**'], rules: restrict(llmBan) },
  { files: ['src/index.ts'], rules: restrict([ban('mock'), 'The library entry must not depend on the mock testbed.'], deviceBan, nativeBan) },
  {
    files: ['src/llm/core/**', 'src/llm/remote/**'],
    rules: restrict(llmBan, deviceBan, nativeBan),
  },
  {
    files: ['src/llm/remote/**'],
    rules: restrict(llmBan, deviceBan, nativeBan, [['../core/**'], 'Import llm/core through its index (../core).']),
  },
  { files: ['src/harness/**'], rules: restrict(harnessBan, nativeBan) },
  {
    files: ['src/harness/core/**'],
    rules: restrict(harnessBan, nativeBan, [ban('mcp'), 'harness/core must not depend on its plugins (harness/mcp).']),
  },
  {
    files: ['src/harness/mcp/**'],
    rules: restrict(harnessBan, nativeBan, [['../core/**'], 'Import harness/core through its index (../core).']),
  },
  {
    files: ['src/agent/**'],
    rules: restrict([ban('mock'), 'agent must not depend on the mock testbed.'], deviceBan, nativeBan),
  },
]);
