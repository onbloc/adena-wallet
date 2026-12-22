// The shipped values, not the ones the suites run with.
const { APP_CONFIG: shipped } = jest.requireActual<typeof import('../../../src/config/app')>('../../../src/config/app');

describe('APP_CONFIG', () => {
  it('holds the expected app constants', () => {
    expect(shipped).toEqual({
      deepLinkScheme: 'adena',
      requestLinkOrigin: 'https://relay.adena.app',
      autoLockMs: 300_000,
      mnemonicStrength: 256,
      dappRequestMaxBytes: 65_536,
      dappRequestTtlMs: 86_400_000,
      dappApproveDelayMs: 1_000,
      dappHighFeeUgnot: 1_000_000,
    });
  });
});
