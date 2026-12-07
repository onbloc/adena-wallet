import { isPushSupportedChain } from '../../../src/domain/notification';

describe('isPushSupportedChain', () => {
  it('accepts only gnoland-1 in release builds', () => {
    expect(isPushSupportedChain('gnoland-1', false)).toBe(true);
    expect(isPushSupportedChain('onyx-1', false)).toBe(false);
    expect(isPushSupportedChain('dev.gnoswap', false)).toBe(false);
  });

  it('also accepts the test networks in development builds', () => {
    ['gnoland-1', 'onyx-1', 'dev.gnoswap'].forEach(chainId => expect(isPushSupportedChain(chainId, true)).toBe(true));
    expect(isPushSupportedChain('custom-1', true)).toBe(false);
  });
});
