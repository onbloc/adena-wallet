// Plain Node tests. ESM-only packages are transformed like our own sources (babel.config.js).
module.exports = {
  testEnvironment: 'node',
  testPathIgnorePatterns: ['/node_modules/', '/dist/'],
  transformIgnorePatterns: [
    'node_modules/(?!(ai|@ai-sdk/.*|@workflow/.*|@standard-schema/.*|eventsource-parser|zod|@cfworker/.*)/)',
  ],
};
