import { SwapToken } from '../../../src/domain/swap';
import { TokenType } from '../../../src/domain/token';
import { toTopTokens } from '../../../src/presenters/top-tokens.presenter';
import { Trend } from '../../../src/utils/price';

const token = (symbol: string, overrides: Partial<SwapToken> = {}): SwapToken => ({
  id: `gno.land/r/demo/${symbol.toLowerCase()}.${symbol}`,
  networkId: 'n1',
  family: 'gno',
  type: TokenType.GRC20,
  name: `${symbol} Token`,
  symbol,
  decimals: 6,
  isNative: false,
  swapPath: `gno.land/r/demo/${symbol.toLowerCase()}.${symbol}`,
  verified: true,
  ...overrides,
} as SwapToken);

describe('toTopTokens', () => {
  it('ranks verified tokens by 24h volume, unknown volume last, and cuts to the limit', () => {
    const tokens = [
      token('LOW', { volume24hUsd: 10 }),
      token('NONE'),
      token('HIGH', { volume24hUsd: 1_020_000_000 }),
      token('SPAM', { volume24hUsd: 5e12, verified: false }),
      token('MID', { volume24hUsd: 500 }),
    ];

    expect(toTopTokens(tokens, undefined, 3).map(view => view.symbol)).toEqual(['HIGH', 'MID', 'LOW']);
    expect(toTopTokens(tokens, undefined, 10).map(view => view.symbol)).toEqual(['HIGH', 'MID', 'LOW', 'NONE']);
    expect(toTopTokens(tokens, undefined, 1)[0].volumeLabel).toBe('$1.02B Vol');
  });

  it('prefers the feed price and change, falling back to the DEX price without a change', () => {
    const fed = token('FED', { priceUsd: 9, volume24hUsd: 2 });
    const dex = token('DEX', { priceUsd: 0.05089, volume24hUsd: 1 });
    const prices = { [`${fed.id}:n1`]: { tokenId: fed.id, networkId: 'n1', usd: 1.5, change24h: -1.931 } };
    const [first, second] = toTopTokens([fed, dex], prices, 5);

    expect(first).toMatchObject({ key: fed.id, priceLabel: '$1.50', changeLabel: '▼ 1.93%', trend: Trend.NEGATIVE });
    expect(second).toMatchObject({ key: dex.id, priceLabel: '$0.05089', changeLabel: undefined, trend: Trend.NEUTRAL, volumeLabel: '$1.00 Vol' });
  });

  it('leaves the price empty when neither source has one', () => {
    expect(toTopTokens([token('X')], undefined, 1)[0].priceLabel).toBeUndefined();
  });
});
