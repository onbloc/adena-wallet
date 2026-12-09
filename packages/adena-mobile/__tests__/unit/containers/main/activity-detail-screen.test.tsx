import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Linking } from 'react-native';

import { ADENA_LINKS } from '../../../../src/config/endpoints';
import { ActivityDetailScreen } from '../../../../src/containers/main/activity-detail-screen';
import { Activity } from '../../../../src/domain/activity';
import { ChainFamily, Network } from '../../../../src/domain/network';
import { Token, TokenType } from '../../../../src/domain/token';
import { useWalletAssets } from '../../../../src/hooks/use-wallet-assets';
import { useToastStore } from '../../../../src/stores/toast.store';
import { anchorPopovers } from '../../../helpers/popover';
import { createWrapper, NETWORK } from '../../../helpers/query-wrapper';
import { wrapPage } from '../../components/pages/render-page';

jest.mock('../../../../src/hooks/use-wallet-assets', () => ({ useWalletAssets: jest.fn() }));

type ActivityDetailProps = Parameters<typeof ActivityDetailScreen>[0];

const ACTIVITY: Activity = { hash: 'ABC', type: 'TRANSFER', title: 'Sent', status: 'SUCCESS', direction: 'out', amount: { value: '1000000', denom: 'ugnot' } };

const GNOT: Token = { id: 'ugnot', networkId: NETWORK.id, family: NETWORK.family, type: TokenType.NATIVE, name: 'Gno.land', symbol: 'GNOT', decimals: 6, denom: 'ugnot', isNative: true };
const GNS: Token = { id: 'gno.land/r/gnoswap/gns.GNS', networkId: NETWORK.id, family: NETWORK.family, type: TokenType.GRC20, name: 'Gnoswap', symbol: 'GNS', decimals: 6, pkgPath: 'gno.land/r/gnoswap/gns', isNative: false };
const PRICES = { [`ugnot:${NETWORK.id}`]: { tokenId: 'ugnot', networkId: NETWORK.id, usd: 2, change24h: null } };

interface SetupOptions { network?: Network; activity?: Activity; tokens?: Token[]; prices?: Record<string, unknown>; services?: Record<string, unknown> }

const setup = async ({ network = NETWORK, activity = ACTIVITY, tokens = [], prices, services = {} }: SetupOptions = {}) => {
  jest.mocked(useWalletAssets).mockReturnValue({ allTokens: tokens, network, prices } as unknown as ReturnType<typeof useWalletAssets>);
  const { Wrapper } = createWrapper(services);
  const props = { navigation: { goBack: jest.fn() }, route: { key: 'ActivityDetail', name: 'ActivityDetail', params: { activity } } } as unknown as ActivityDetailProps;

  await render(wrapPage(<Wrapper><ActivityDetailScreen {...props} /></Wrapper>));
};

describe('ActivityDetailScreen', () => {
  beforeEach(() => {
    useToastStore.setState({ toast: null });
    anchorPopovers();
  });
  afterEach(() => jest.restoreAllMocks());

  it('shows a toast when the explorer cannot be opened', async () => {
    jest.spyOn(Linking, 'openURL').mockRejectedValueOnce(new Error('no handler'));
    await setup();

    await fireEvent.press(screen.getByRole('button', { name: 'View on Gnoscan' }));

    await waitFor(() => expect(useToastStore.getState().toast).toMatchObject({ tone: 'error', message: 'Couldn’t open Gnoscan' }));
  });

  it('names the Cosmos network explorer', async () => {
    await setup({ network: { ...NETWORK, family: ChainFamily.COSMOS, addressPrefix: 'atone', linkUrl: 'https://www.mintscan.io/atomone' } });

    expect(screen.getByRole('button', { name: 'View on Mintscan' })).toBeTruthy();
    await fireEvent.press(screen.getByTestId('activity-menu'));
    expect(screen.getByText('View on Mintscan')).toBeTruthy();
  });

  it('shows a transfer with its token image, USD values and the network fee', async () => {
    await setup({
      tokens: [GNOT],
      prices: PRICES,
      activity: { ...ACTIVITY, to: 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5', networkFee: { value: '1000', denom: 'ugnot' }, timestamp: '2026-09-18T14:29:00' },
    });

    expect(screen.getByRole('header', { name: '1 GNOT' })).toBeTruthy();
    expect(screen.getByText('$2.00')).toBeTruthy();
    expect(screen.getByText('Network fee')).toBeTruthy();
    expect(screen.getByText('<$0.01')).toBeTruthy();
    expect(screen.queryByText('Network cost')).toBeNull();
    expect(screen.getByText('September 18, 2026 2:29 PM')).toBeTruthy();
    // The token's monogram replaces the generic send glyph.
    expect(screen.getByText('G')).toBeTruthy();

    await fireEvent.press(screen.getByText('Show more'));
    expect(screen.getByText('Sep 18, 2026 2:29 PM')).toBeTruthy();
  });

  it('falls back to the fee token amount without a price', async () => {
    await setup({ tokens: [GNOT], activity: { ...ACTIVITY, networkFee: { value: '1000', denom: 'ugnot' } } });

    expect(screen.getByText('0.001 GNOT')).toBeTruthy();
    expect(screen.queryByText('$2.00')).toBeNull();
  });

  it('lays out a swap as sent and received blocks with the rows after Show more', async () => {
    const swap: Activity = {
      hash: 'ABC',
      type: 'SWAP',
      typeName: 'Swap',
      title: 'Swapped',
      status: 'SUCCESS',
      direction: 'none',
      amount: { value: '1000000', denom: 'ugnot' },
      swap: { sent: { value: '1000000', denom: 'ugnot' }, received: { value: '4550753', denom: 'gno.land/r/gnoswap/gns.GNS' } },
      networkFee: { value: '1000', denom: 'ugnot' },
      height: 42,
      timestamp: '2026-09-18T14:29:00',
    };

    await setup({ tokens: [GNOT, GNS], prices: PRICES, activity: swap });

    expect(screen.getByRole('header', { name: 'Transaction details' })).toBeTruthy();
    expect(screen.getByText('Swapped')).toBeTruthy();
    expect(screen.getByText('1 GNOT')).toBeTruthy();
    expect(screen.getByText('$2.00')).toBeTruthy();
    expect(screen.getByText('4.550753 GNS')).toBeTruthy();
    expect(screen.getByText('Gnoswap')).toBeTruthy();
    expect(screen.getByText('Network fee')).toBeTruthy();
    expect(screen.getByText('Transaction')).toBeTruthy();
    expect(screen.getByText('Sep 18, 2026 2:29 PM')).toBeTruthy();
    expect(screen.queryByText('42')).toBeNull();

    await fireEvent.press(screen.getByText('Show more'));
    expect(screen.getByText('42')).toBeTruthy();
    expect(screen.getAllByText('Sep 18, 2026 2:29 PM')).toHaveLength(1);
  });

  it('loads the executed amounts of a swap the history listed without them', async () => {
    const getSwap = jest.fn(async () => ({ sent: { value: '1000000', denom: 'ugnot' }, received: { value: '4550753', denom: 'gno.land/r/gnoswap/gns.GNS' } }));
    const swap: Activity = { hash: 'ABC', type: 'SWAP', typeName: 'Swap', title: 'Swapped', status: 'SUCCESS', direction: 'none' };

    await setup({ tokens: [GNOT, GNS], prices: PRICES, activity: swap, services: { activityService: { getSwap } } });

    expect(await screen.findByText('4.550753 GNS')).toBeTruthy();
    expect(screen.getByText('1 GNOT')).toBeTruthy();
    expect(getSwap).toHaveBeenCalledWith('ABC', NETWORK);
  });

  it('opens the help page from the menu', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);

    await setup();
    await fireEvent.press(screen.getByTestId('activity-menu'));
    await fireEvent.press(screen.getByText('Get help'));

    expect(openURL).toHaveBeenCalledWith(ADENA_LINKS.help);
  });
});
