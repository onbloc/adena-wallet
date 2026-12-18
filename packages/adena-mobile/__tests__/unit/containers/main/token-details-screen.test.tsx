import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Share } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { TokenDetailsScreen } from '../../../../src/containers/main/token-details-screen';
import { ManagedToken, Token, TokenSource, TokenType } from '../../../../src/domain/token';
import { UnlistedToken, useUnlistedToken } from '../../../../src/hooks/use-unlisted-token';
import { useWalletAssets } from '../../../../src/hooks/use-wallet-assets';
import { useMarketDataQuery, useTokenInfoQuery } from '../../../../src/queries/market.queries';
import { useTokenBalancesQuery, useTokenPricesQuery } from '../../../../src/queries/token.queries';
import { StorageFavoriteRepository } from '../../../../src/repositories/favorite.repository';
import { FavoriteService } from '../../../../src/services/favorite.service';
import { MemoryKeyValueStore } from '../../../../src/storage/memory-key-value-store';
import { useToastStore } from '../../../../src/stores/toast.store';
import { anchorPopovers } from '../../../helpers/popover';
import { ACCOUNT, createTestQueryClient, NETWORK } from '../../../helpers/query-wrapper';

jest.mock('../../../../src/hooks/use-wallet-assets', () => ({ useWalletAssets: jest.fn() }));
jest.mock('../../../../src/hooks/use-unlisted-token', () => ({ useUnlistedToken: jest.fn() }));
jest.mock('../../../../src/queries/market.queries', () => ({ useMarketDataQuery: jest.fn(), useTokenInfoQuery: jest.fn() }));
jest.mock('../../../../src/queries/token.queries', () => ({ useTokenBalancesQuery: jest.fn(), useTokenPricesQuery: jest.fn() }));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const GNOT: Token = { id: 'ugnot', networkId: NETWORK.id, family: NETWORK.family, type: TokenType.NATIVE, name: 'Gno.land', symbol: 'GNOT', decimals: 6, denom: 'ugnot', isNative: true };
const query = (data?: unknown, overrides: object = {}) => ({ data, isPending: false, isError: false, isFetching: false, isPlaceholderData: false, refetch: jest.fn(), ...overrides });
const CHART = { priceUsd: 2, changePercent: 5, chart: [{ priceUsd: 1 }, { priceUsd: 2 }] };

const setup = async ({
  tokens = [GNOT],
  tokensLoading = false,
  market = query({ chart: [] }),
  info = query({ stats: {}, links: [{ label: 'Website', url: 'https://site.example' }], about: 'About text' }),
  unlisted = { loading: false, adding: false } as UnlistedToken,
  tokenId = 'ugnot',
  account = null as typeof ACCOUNT | null,
  onrampSupported = false,
} = {}) => {
  jest.mocked(useUnlistedToken).mockReturnValue(unlisted);
  jest.mocked(useWalletAssets).mockReturnValue({ account, network: NETWORK, allTokens: tokens, tokensLoading } as unknown as ReturnType<typeof useWalletAssets>);
  jest.mocked(useTokenBalancesQuery).mockReturnValue(query({}) as unknown as ReturnType<typeof useTokenBalancesQuery>);
  jest.mocked(useTokenPricesQuery).mockReturnValue(query({}) as unknown as ReturnType<typeof useTokenPricesQuery>);
  jest.mocked(useMarketDataQuery).mockReturnValue(market as unknown as ReturnType<typeof useMarketDataQuery>);
  jest.mocked(useTokenInfoQuery).mockReturnValue(info as unknown as ReturnType<typeof useTokenInfoQuery>);
  const navigation = { goBack: jest.fn(), navigate: jest.fn() };
  const tokenService = { setVisibility: jest.fn() };
  const favoriteService = new FavoriteService(new StorageFavoriteRepository(new MemoryKeyValueStore()));
  const client = createTestQueryClient();
  const Screen = TokenDetailsScreen as unknown as React.ComponentType<{ navigation: unknown; route: unknown }>;
  const { ContainerProvider } = jest.requireActual('../../../../src/di/container-provider');

  const tree = (): React.ReactElement => (
    <SafeAreaProvider initialMetrics={metrics}>
      <QueryClientProvider client={client}>
        <ContainerProvider container={{ favoriteService, marketDataService: { isSupported: () => true }, onrampService: { isSupported: () => onrampSupported }, tokenService }}>
          <Screen navigation={navigation} route={{ key: 'TokenDetails', name: 'TokenDetails', params: { tokenId } }} />
        </ContainerProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
  const view = await render(tree());

  return { navigation, tokenService, favoriteService, client, rerender: () => view.rerender(tree()) };
};

describe('TokenDetailsScreen', () => {
  afterEach(() => jest.restoreAllMocks());

  it('keeps the top bar while the token list loads', async () => {
    const { navigation } = await setup({ tokens: [], tokensLoading: true });

    expect(screen.getByText('Token details')).toBeTruthy();
    expect(screen.getByLabelText('Loading token')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });

  it('shows a token the wallet does not list without Send or Receive', async () => {
    const onAdd = jest.fn();
    const FOO: Token = { ...GNOT, id: 'gno.land/r/demo/foo.FOO', type: TokenType.GRC20, name: 'Foo', symbol: 'FOO', denom: undefined, isNative: false };

    await setup({ tokens: [], tokenId: FOO.id, unlisted: { token: FOO, loading: false, onAdd, adding: false } });

    expect(screen.getByText('Foo')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Receive' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Add to wallet' }));
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it('hides Buy while the feature is off, even for a token a provider supports', async () => {
    await setup({ onrampSupported: true });

    expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();
    expect(screen.queryByTestId('token-buy')).toBeNull();
  });

  it('keeps the spinner while an unlisted token is looked up', async () => {
    await setup({ tokens: [], tokenId: 'gno.land/r/demo/foo.FOO', unlisted: { loading: true, adding: false } });

    expect(screen.getByLabelText('Loading token')).toBeTruthy();
  });

  it('explains a token missing from the network and offers a way back', async () => {
    const { navigation } = await setup({ tokens: [] });

    expect(screen.getByText('Token not found')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Go back' }));
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });

  it('reports a share sheet that cannot be opened', async () => {
    jest.spyOn(Share, 'share').mockRejectedValue(new Error('no share sheet'));
    useToastStore.setState({ toast: null });

    await setup();
    anchorPopovers();
    await fireEvent.press(screen.getByRole('button', { name: 'More options' }));
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Share' }));

    expect(Share.share).toHaveBeenCalledWith(
      { title: 'Get GNOT on ADENA', message: 'https://site.example' },
      { subject: 'Get GNOT on ADENA', dialogTitle: 'Get GNOT on ADENA' },
    );
    await waitFor(() => expect(useToastStore.getState().toast).toMatchObject({ message: 'Couldn’t open the share sheet', tone: 'error' }));
  });

  it('offers no Share for a native coin without any link', async () => {
    await setup({ info: query({ stats: {}, links: [] }) });

    anchorPopovers();
    await fireEvent.press(screen.getByRole('button', { name: 'More options' }));
    expect(screen.queryByRole('menuitem', { name: 'Share' })).toBeNull();
  });

  it('loads the price, change, chart and About together', async () => {
    const { rerender } = await setup({ market: query(CHART), info: query(undefined, { isPending: true }) });

    expect(screen.queryByText('$2.00')).toBeNull();
    expect(screen.queryByText('About text')).toBeNull();
    expect(screen.getAllByLabelText('Loading').length).toBeGreaterThanOrEqual(3);

    jest.mocked(useTokenInfoQuery).mockReturnValue(query({ stats: { marketCapUsd: 1000 }, links: [], about: 'About text' }) as unknown as ReturnType<typeof useTokenInfoQuery>);
    await rerender();
    expect(screen.getByText('$2.00')).toBeTruthy();
    expect(screen.getByText('▲ 5.00%')).toBeTruthy();
    expect(screen.getByText('About text')).toBeTruthy();
    expect(screen.queryByText('Market cap')).toBeNull();
    expect(screen.queryByLabelText('Loading')).toBeNull();
  });

  it('dims the previous chart under a spinner while another range loads', async () => {
    const { rerender } = await setup({ market: query(CHART, { isPlaceholderData: true, isFetching: true }) });

    expect(screen.getByLabelText('Updating chart')).toBeTruthy();
    expect(screen.getByLabelText('GNOT price chart').props.accessibilityState).toEqual({ busy: true });
    expect(screen.getByText('$2.00')).toBeTruthy();

    jest.mocked(useMarketDataQuery).mockReturnValue(query(CHART) as unknown as ReturnType<typeof useMarketDataQuery>);
    await rerender();
    expect(screen.queryByLabelText('Updating chart')).toBeNull();
    expect(screen.getByLabelText('GNOT price chart').props.accessibilityState).toEqual({ busy: false });
  });

  it('shows a chart skeleton when the range switch has no previous line', async () => {
    await setup({ market: query({ chart: [] }, { isPlaceholderData: true, isFetching: true }) });

    expect(screen.queryByLabelText('Updating chart')).toBeNull();
    expect(screen.queryByText('No price history yet')).toBeNull();
    expect(screen.getByLabelText('Loading')).toBeTruthy();
  });

  it('hides a listed token from the menu with the Manage tokens flag and never offers Buy', async () => {
    useToastStore.setState({ toast: null });
    const FOO: ManagedToken = { ...GNOT, id: 'gno.land/r/demo/foo.FOO', type: TokenType.GRC20, name: 'Foo', symbol: 'FOO', denom: undefined, isNative: false, visible: true, source: TokenSource.DISCOVERED };
    const { tokenService, client } = await setup({ tokens: [FOO], tokenId: FOO.id, account: ACCOUNT });
    const invalidate = jest.spyOn(client, 'invalidateQueries');

    expect(screen.queryByRole('button', { name: 'Buy' })).toBeNull();
    const trigger = screen.getByRole('button', { name: 'More options' });

    anchorPopovers();
    await fireEvent.press(trigger);
    expect(screen.getByRole('menuitem', { name: 'Send' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Hide token' }));

    expect(tokenService.setVisibility).toHaveBeenCalledWith(ACCOUNT, NETWORK, FOO.id, false);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: expect.arrayContaining(['token-list', NETWORK.id, ACCOUNT.id]) });
    expect(useToastStore.getState().toast).toMatchObject({ message: 'FOO hidden' });
  });

  it('offers Unhide for a hidden token and no hide option for the native coin', async () => {
    const FOO: ManagedToken = { ...GNOT, id: 'gno.land/r/demo/foo.FOO', type: TokenType.GRC20, name: 'Foo', symbol: 'FOO', denom: undefined, isNative: false, visible: false, source: TokenSource.DISCOVERED };
    const { tokenService } = await setup({ tokens: [FOO], tokenId: FOO.id, account: ACCOUNT });
    const trigger = screen.getByRole('button', { name: 'More options' });

    anchorPopovers();
    await fireEvent.press(trigger);
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Unhide token' }));
    expect(tokenService.setVisibility).toHaveBeenCalledWith(ACCOUNT, NETWORK, FOO.id, true);

    await setup({ tokens: [{ ...GNOT, visible: true, source: TokenSource.DEFAULT } as ManagedToken], account: ACCOUNT });
    const coinTrigger = screen.getByRole('button', { name: 'More options' });

    anchorPopovers();
    await fireEvent.press(coinTrigger);
    expect(screen.queryByRole('menuitem', { name: 'Hide token' })).toBeNull();
  });

  it('stars and unstars the token from the star next to its name', async () => {
    const { favoriteService } = await setup();

    await fireEvent.press(screen.getByRole('button', { name: 'Add to favorites' }));
    expect(favoriteService.isTokenFavorite(NETWORK.id, 'ugnot')).toBe(true);

    await fireEvent.press(screen.getByRole('button', { name: 'Remove from favorites' }));
    expect(favoriteService.isTokenFavorite(NETWORK.id, 'ugnot')).toBe(false);
    expect(screen.getByRole('button', { name: 'Add to favorites' })).toBeTruthy();
  });
});
