import { useNetwork } from '@hooks/use-network';
import { useTokenPrices } from '@hooks/use-token-prices';
import { renderHook } from '@testing-library/react';
import { TokenModel, TokenPrice } from '@types';
import type { MockedFunction } from 'vitest';

import { useTransferTokenPrice } from './use-transfer-token-price';

vi.mock('@hooks/use-network', () => ({
  useNetwork: vi.fn(),
}));
vi.mock('@hooks/use-token-prices', () => ({
  useTokenPrices: vi.fn(),
}));

const mockedUseNetwork = useNetwork as MockedFunction<typeof useNetwork>;
const mockedUseTokenPrices = useTokenPrices as MockedFunction<typeof useTokenPrices>;

const GNOT_PRICE: TokenPrice = {
  tokenId: 'ugnot',
  networkId: 'gnoland-1',
  usd: 12.5,
  change24h: null,
};

const gnot = (tokenId: string): TokenModel =>
  ({
    tokenId,
    networkId: 'gnoland-1',
    type: 'gno-native',
    denom: 'ugnot',
    symbol: 'GNOT',
    decimals: 6,
  }) as unknown as TokenModel;

beforeEach(() => {
  mockedUseNetwork.mockReturnValue({
    currentNetwork: { networkId: 'gnoland-1' },
  } as unknown as ReturnType<typeof useNetwork>);
  mockedUseTokenPrices.mockReturnValue({
    tokenPrices: { 'ugnot:gnoland-1': GNOT_PRICE },
    isFetched: true,
    isError: false,
    isAwaitingQuotes: false,
    isQuoteIncomplete: false,
    isQuotePartial: false,
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('useTransferTokenPrice', () => {
  it.each(['ugnot', 'GNOT'])('quotes GNOT stored as "%s" by its denom', (tokenId) => {
    const { result } = renderHook(() => useTransferTokenPrice(gnot(tokenId)));

    expect(mockedUseTokenPrices).toHaveBeenLastCalledWith([
      { tokenId: 'ugnot', networkId: 'gnoland-1', decimals: 6 },
    ]);
    expect(result.current).toEqual({ price: GNOT_PRICE, isLoading: false });
  });

  it('asks for nothing without a token', () => {
    const { result } = renderHook(() => useTransferTokenPrice(null));

    expect(mockedUseTokenPrices).toHaveBeenLastCalledWith([]);
    expect(result.current).toEqual({ price: undefined, isLoading: false });
  });
});
