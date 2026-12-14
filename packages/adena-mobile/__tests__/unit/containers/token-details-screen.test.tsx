import { QueryClient } from '@tanstack/react-query';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Share } from 'react-native';

import { TokenDetailsScreen } from '../../../src/containers/main/token-details-screen';
import { ChartRange, TokenMarketData, TokenMarketInfo } from '../../../src/domain/market';
import { anchorPopovers } from '../../helpers/popover';
import { renderScreen, resetStores, setupWallet } from '../../helpers/render-screen';
import { API_URL, RESOURCE_BASE } from '../../helpers/test-container';

const PERUN = 'gno.land/r/demo/defi/grc20factory.PERUN';
const client = (): QueryClient => new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });

const market = (range: ChartRange, changePercent: number, extra: Partial<TokenMarketData> = {}): TokenMarketData => ({
  tokenId: 'ugnot',
  networkId: 'gnoland-1',
  range,
  priceUsd: 0.05,
  changePercent,
  chart: [{ timestamp: 1, priceUsd: 0.04 }, { timestamp: 2, priceUsd: 0.05 }],
  ...extra,
});

const info: TokenMarketInfo = {
  tokenId: 'ugnot',
  networkId: 'gnoland-1',
  stats: { marketCapUsd: 10_000_000, high52wUsd: 0.09, low52wUsd: 0.01 },
  links: [{ label: 'Website', url: 'https://gno.land' }],
  about: 'Gno.land is a platform for smart contracts.',
};

const setup = async () => {
  const wallet = await setupWallet();

  wallet.env.http
    .on(`${RESOURCE_BASE}/gno-native/gnoland-1.json`, [{ denom: 'ugnot', name: 'Gno.land', symbol: 'GNOT', decimals: 6 }])
    .on(`${RESOURCE_BASE}/grc20/gnoland-1.json`, [])
    .on(`${API_URL}/v1/prices`, { data: { items: [] } })
    .on(`${API_URL}/v1/accounts/${wallet.address}`, {
      data: { assets: [{ tokenType: 'GRC20', tokenId: PERUN, tokenKey: PERUN, packagePath: 'gno.land/r/demo/defi/grc20factory', name: 'Perun', symbol: 'PERUN', decimals: 6, amount: '5', logoUrl: null }] },
    });
  wallet.env.gno.state.balances[wallet.address] = '2500000ugnot';
  wallet.env.gno.state.evaluate = (): string => '(true bool)\n(7000000 int64)';
  return wallet;
};

jest.setTimeout(30_000);

describe('TokenDetailsScreen', () => {
  beforeEach(() => {
    resetStores();
  });

  it('shows native market data with the colored period change and switches ranges', async () => {
    const { env } = await setup();
    const changes: Partial<Record<ChartRange, number>> = { '1D': 5, '1W': -3, '1M': 0.001 };
    const getMarketData = jest.spyOn(env.container.marketDataService, 'getMarketData')
      .mockImplementation(async (_token, _network, range) => market(range, changes[range] ?? 0));
    const getTokenInfo = jest.spyOn(env.container.marketDataService, 'getTokenInfo').mockResolvedValue(info);
    const { navigation, container } = await renderScreen(TokenDetailsScreen, { env, client: client(), params: { tokenId: 'ugnot' } });

    expect(await screen.findByText('▲ 5.00%', {}, { timeout: 5000 })).toBeTruthy();
    expect(await screen.findByText('About Gno.land')).toBeTruthy();
    expect(screen.getByText('2.5 GNOT')).toBeTruthy();
    expect(screen.queryByText('Market cap')).toBeNull();
    expect(screen.queryByText('Website')).toBeNull();

    await fireEvent.press(screen.getByRole('tab', { name: '1W' }));
    expect(await screen.findByText('▼ 3.00%')).toBeTruthy();
    await fireEvent.press(screen.getByRole('tab', { name: '1M' }));
    expect(await screen.findByText('0.00%')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Send' }));
    expect(navigation.navigate).toHaveBeenCalledWith('SendRecipient', { tokenId: 'ugnot' });
    await fireEvent.press(screen.getByRole('button', { name: 'Receive' }));
    expect(navigation.navigate).toHaveBeenCalledWith('Receive');

    const calls = getMarketData.mock.calls.length;
    const [refresh] = container.queryAll(node => node.type === 'RCTRefreshControl');

    await fireEvent(refresh, 'refresh');
    await waitFor(() => expect(getMarketData.mock.calls.length).toBeGreaterThan(calls));
    // Range switches reuse the token info; only the pull-to-refresh refetches it.
    expect(getTokenInfo).toHaveBeenCalledTimes(2);

    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('shares the first wallet link of the token from the menu', async () => {
    const { env } = await setup();
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction, activityType: undefined });

    jest.spyOn(env.container.marketDataService, 'getMarketData').mockResolvedValue(market('1D', 1));
    jest.spyOn(env.container.marketDataService, 'getTokenInfo').mockResolvedValue(info);
    await renderScreen(TokenDetailsScreen, { env, client: client(), params: { tokenId: 'ugnot' } });

    expect(await screen.findByText('About Gno.land')).toBeTruthy();
    anchorPopovers();
    await fireEvent.press(screen.getByTestId('token-menu'));
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Share' }));
    expect(share).toHaveBeenCalledWith(
      { title: 'Get GNOT on ADENA', message: 'https://gno.land' },
      { subject: 'Get GNOT on ADENA', dialogTitle: 'Get GNOT on ADENA' },
    );
  });

  it('shows placeholders while the market is pending and shares the Gnoscan page of a GRC20 token meanwhile', async () => {
    const { env } = await setup();
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction, activityType: undefined });

    jest.spyOn(env.container.marketDataService, 'getMarketData').mockReturnValue(new Promise(() => undefined));
    jest.spyOn(env.container.marketDataService, 'getTokenInfo').mockReturnValue(new Promise(() => undefined));
    await renderScreen(TokenDetailsScreen, { env, client: client(), params: { tokenId: PERUN } });

    expect(await screen.findByText('Perun')).toBeTruthy();
    expect(screen.getAllByLabelText('Loading').length).toBeGreaterThan(0);

    anchorPopovers();
    await fireEvent.press(screen.getByTestId('token-menu'));
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Share' }));
    expect(share).toHaveBeenCalledWith(
      { title: expect.stringMatching(/^Get \S+ on ADENA$/), message: expect.stringContaining(`/tokens/${PERUN}?`) },
      expect.objectContaining({ subject: expect.stringMatching(/^Get \S+ on ADENA$/) }),
    );
  });

  it('shows the unavailable state for an unknown token', async () => {
    const { env } = await setup();

    await renderScreen(TokenDetailsScreen, { env, client: client(), params: { tokenId: 'unknown' } });

    expect(await screen.findByText('Token not found')).toBeTruthy();
  });
});
