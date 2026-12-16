import { isPushSupportedChain } from '../../../src/domain/notification';

describe('isPushSupportedChain', () => {
  it('accepts only gnoland-1 on the prd push server', () => {
    expect(isPushSupportedChain('gnoland-1', false)).toBe(true);
    expect(isPushSupportedChain('onyx-1', false)).toBe(false);
    expect(isPushSupportedChain('dev.gnoswap', false)).toBe(false);
  });

  it('also accepts the test networks on the dev push server', () => {
    ['gnoland-1', 'onyx-1'].forEach(chainId => expect(isPushSupportedChain(chainId, true)).toBe(true));
    expect(isPushSupportedChain('dev.gnoswap', true)).toBe(false);
  });
});
