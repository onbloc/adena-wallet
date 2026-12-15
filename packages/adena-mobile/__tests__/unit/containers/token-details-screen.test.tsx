import { QueryClient } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Share } from 'react-native';

import { TokenDetailsScreen } from '../../../src/containers/main/token-details-screen';
import { ChartRange, TokenMarketData, TokenMarketInfo } from '../../../src/domain/market';
import { SwapToken } from '../../../src/domain/swap';
import { TokenType } from '../../../src/domain/token';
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
    jest.restoreAllMocks();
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

  it('shows a token known only to the network’s DEX, as Search and Home recommend it, without offering Add', async () => {
    const { env, network } = await setup();
    const gns: SwapToken = {
      id: 'gno.land/r/gnoswap/gns.GNS',
      networkId: network.id,
      family: network.family,
      type: TokenType.GRC20,
      name: 'Gnoswap',
      symbol: 'GNS',
      decimals: 6,
      pkgPath: 'gno.land/r/gnoswap/gns',
      isNative: false,
      swapPath: 'gno.land/r/gnoswap/gns.GNS',
      verified: true,
      volume24hUsd: 9_000,
    } as SwapToken;

    // Not in the chain registry.
    jest.spyOn(env.container.chainRegistry.assets(network), 'findToken').mockResolvedValue(null);
    jest.spyOn(env.container.swapService, 'isSupported').mockReturnValue(true);
    let releaseList!: () => void;
    const getTokens = jest.spyOn(env.container.swapService, 'getTokens').mockReturnValue(new Promise((resolve) => {
      releaseList = () => resolve([gns]);
    }));
    const getToken = jest.spyOn(env.container.exploreService, 'getToken');
    const getMarketData = jest.spyOn(env.container.marketDataService, 'getMarketData').mockResolvedValue(market('1D', 2, { tokenId: gns.id }));

    jest.spyOn(env.container.marketDataService, 'getTokenInfo').mockResolvedValue({ ...info, tokenId: gns.id, about: 'Gnoswap governance token.' });
    await renderScreen(TokenDetailsScreen, { env, client: client(), params: { tokenId: gns.id } });

    // While the DEX list loads the lookup keeps waiting instead of reporting the token missing.
    await waitFor(() => expect(getTokens).toHaveBeenCalled());
    expect(screen.queryByText('Token not found')).toBeNull();
    expect(getToken).not.toHaveBeenCalled();
    await act(async () => releaseList());
    expect(await screen.findByText('About Gnoswap')).toBeTruthy();
    expect(screen.queryByText('Token not found')).toBeNull();
    expect(getTokens).toHaveBeenCalledWith(expect.objectContaining({ id: network.id }));
    // The chart gets a plain token, not the DEX entry.
    expect(getMarketData.mock.calls[0][0]).not.toHaveProperty('swapPath');
    expect(getMarketData.mock.calls[0][0]).toMatchObject({ id: gns.id, symbol: 'GNS' });
    expect(getToken).not.toHaveBeenCalled();
    // Adding still needs the chain registry; the DEX list alone does not qualify.
    expect(screen.queryByTestId('token-add')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
  });

  it('falls back to the explore API for a token missing from the DEX list, and ignores other networks’ DEX entries', async () => {
    const { env, network } = await setup();
    const other = { id: 'gno.land/r/demo/foo.FOO', networkId: 'other-net', name: 'Foo', symbol: 'FOO', decimals: 6, type: TokenType.GRC20, swapPath: 'x', verified: true } as unknown as SwapToken;

    jest.spyOn(env.container.chainRegistry.assets(network), 'findToken').mockResolvedValue(null);
    jest.spyOn(env.container.swapService, 'isSupported').mockReturnValue(true);
    jest.spyOn(env.container.swapService, 'getTokens').mockResolvedValue([other]);
    jest.spyOn(env.container.exploreService, 'isSupported').mockReturnValue(true);
    const getToken = jest.spyOn(env.container.exploreService, 'getToken').mockResolvedValue(null);

    await renderScreen(TokenDetailsScreen, { env, client: client(), params: { tokenId: other.id } });

    expect(await screen.findByText('Token not found')).toBeTruthy();
    expect(getToken).toHaveBeenCalledWith(expect.objectContaining({ id: network.id }), other.id);
  });

  it('shows the unavailable state for an unknown token', async () => {
    const { env } = await setup();

    await renderScreen(TokenDetailsScreen, { env, client: client(), params: { tokenId: 'unknown' } });

    expect(await screen.findByText('Token not found')).toBeTruthy();
  });
});
