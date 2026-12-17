import { act, fireEvent, screen } from '@testing-library/react-native';

import { AssetsScreen } from '../../../src/containers/main/assets-screen';
import { ManagedToken, TokenSource } from '../../../src/domain/token';
import { getNativeTokenFor } from '../../../src/resources';
import { renderScreen, resetStores, setupWallet } from '../../helpers/render-screen';

describe('AssetsScreen', () => {
  beforeEach(() => {
    resetStores();
    jest.restoreAllMocks();
  });

  afterEach(() => act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
  }));

  it('lists the visible tokens, then the hidden ones with their balances', async () => {
    const { env } = await setupWallet();
    const network = env.container.networkService.getCurrentNetwork();
    const native: ManagedToken = { ...getNativeTokenFor(network), visible: true, source: TokenSource.DEFAULT };
    const base = { networkId: network.id, family: network.family, decimals: 6, isNative: false, source: TokenSource.DISCOVERED } as const;
    const hidden = { ...native, ...base, id: 'gno.land/r/demo/bar.BAR', type: 'grc20', name: 'Bar Token', symbol: 'BAR', denom: undefined, visible: false } as ManagedToken;

    jest.spyOn(env.container.tokenService, 'getTokenList').mockResolvedValue([native, hidden]);
    jest.spyOn(env.container.tokenService, 'getBalances').mockImplementation(async (_account, _network, tokens) =>
      Object.fromEntries(tokens.map(token => [token.id, token.id === hidden.id ? '2500000' : '1000000'])));
    jest.spyOn(env.container.priceService, 'getPrices').mockResolvedValue({});
    const { navigation } = await renderScreen(AssetsScreen, { env });

    expect(await screen.findByText('Hidden tokens (1)')).toBeTruthy();
    expect(await screen.findByText('2.5 BAR')).toBeTruthy();
    await fireEvent.press(screen.getByText('Bar Token'));
    expect(navigation.navigate).toHaveBeenLastCalledWith('TokenDetails', { tokenId: hidden.id });
  });

  it('refetches the hidden balances on pull to refresh', async () => {
    const { env } = await setupWallet();
    const network = env.container.networkService.getCurrentNetwork();
    const native: ManagedToken = { ...getNativeTokenFor(network), visible: true, source: TokenSource.DEFAULT };
    const base = { networkId: network.id, family: network.family, decimals: 6, isNative: false, source: TokenSource.DISCOVERED } as const;
    const hidden = { ...native, ...base, id: 'gno.land/r/demo/bar.BAR', type: 'grc20', name: 'Bar Token', symbol: 'BAR', denom: undefined, visible: false } as ManagedToken;
    let hiddenAmount = '2500000';

    jest.spyOn(env.container.tokenService, 'getTokenList').mockResolvedValue([native, hidden]);
    jest.spyOn(env.container.tokenService, 'getBalances').mockImplementation(async (_account, _network, tokens) =>
      Object.fromEntries(tokens.map(token => [token.id, token.id === hidden.id ? hiddenAmount : '1000000'])));
    jest.spyOn(env.container.priceService, 'getPrices').mockResolvedValue({});
    await renderScreen(AssetsScreen, { env });
    expect(await screen.findByText('2.5 BAR')).toBeTruthy();

    hiddenAmount = '4000000';
    const [scroll] = screen.root!.queryAll(node => typeof node.props.refreshControl?.props?.onRefresh === 'function');

    await act(async () => {
      scroll.props.refreshControl.props.onRefresh();
    });
    expect(await screen.findByText('4 BAR')).toBeTruthy();
  });
});
