// Scenario tests talk to a real model server: same setup as the unit tests, only these files.
module.exports = {
  ...require('./jest.config'),
  testMatch: ['**/*.scenario.ts'],
};
