import Clipboard from '@react-native-clipboard/clipboard';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Linking } from 'react-native';

import { ADENA_LINKS } from '../../../../src/config/endpoints';
import { ActivityDetailScreen } from '../../../../src/containers/main/activity-detail-screen';
import { Activity } from '../../../../src/domain/activity';
import { ChainFamily, Network } from '../../../../src/domain/network';
import { Token, TokenType } from '../../../../src/domain/token';
import { useWalletAssets } from '../../../../src/hooks/use-wallet-assets';
import { useWalletSnapshot } from '../../../../src/hooks/use-wallet-snapshot';
import { useToastStore } from '../../../../src/stores/toast.store';
import { anchorPopovers } from '../../../helpers/popover';
import { createWrapper, NETWORK } from '../../../helpers/query-wrapper';
import { wrapPage } from '../../components/pages/render-page';

jest.mock('../../../../src/hooks/use-wallet-assets', () => ({ useWalletAssets: jest.fn() }));
jest.mock('../../../../src/hooks/use-wallet-snapshot', () => ({ useWalletSnapshot: jest.fn() }));

type ActivityDetailProps = Parameters<typeof ActivityDetailScreen>[0];

const ACTIVITY: Activity = { hash: 'ABC', type: 'TRANSFER', title: 'Sent', status: 'SUCCESS', direction: 'out', amount: { value: '1000000', denom: 'ugnot' } };

const GNOT: Token = { id: 'ugnot', networkId: NETWORK.id, family: NETWORK.family, type: TokenType.NATIVE, name: 'Gno.land', symbol: 'GNOT', decimals: 6, denom: 'ugnot', isNative: true };
const GNS: Token = { id: 'gno.land/r/gnoswap/gns.GNS', networkId: NETWORK.id, family: NETWORK.family, type: TokenType.GRC20, name: 'Gnoswap', symbol: 'GNS', decimals: 6, pkgPath: 'gno.land/r/gnoswap/gns', isNative: false };
const PRICES = { [`ugnot:${NETWORK.id}`]: { tokenId: 'ugnot', networkId: NETWORK.id, usd: 2, change24h: null } };

interface SetupOptions { network?: Network; activity?: Activity; tokens?: Token[]; prices?: Record<string, unknown>; services?: Record<string, unknown> }

const RECIPIENT = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const MY_ADDRESS = 'g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj';
// No saved contacts; one own wallet named "Savings".
const NAME_SERVICES = {
  addressBookService: { findByAddress: () => undefined },
  accountService: { getAccounts: () => [{ id: 'acc-2', name: 'Savings' }], getAddress: () => MY_ADDRESS },
};

const setup = async ({ network = NETWORK, activity = ACTIVITY, tokens = [], prices, services = {} }: SetupOptions = {}) => {
  jest.mocked(useWalletAssets).mockReturnValue({ allTokens: tokens, network, prices } as unknown as ReturnType<typeof useWalletAssets>);
  jest.mocked(useWalletSnapshot).mockReturnValue({ network, networks: [network] } as unknown as ReturnType<typeof useWalletSnapshot>);
  const { Wrapper } = createWrapper({ ...NAME_SERVICES, ...services });
  const props = { navigation: { goBack: jest.fn() }, route: { key: 'ActivityDetail', name: 'ActivityDetail', params: { activity, networkId: network.id } } } as unknown as ActivityDetailProps;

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

  it('hides the explorer for a custom network', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockClear().mockResolvedValue(undefined);
    const rpcUrl = 'https://rpc.example.com/v1/key_8f3a9c';

    await setup({ network: { ...NETWORK, id: `custom:test:${rpcUrl}`, rpcUrl, isCustom: true } });

    expect(screen.queryByRole('button', { name: 'View on Gnoscan' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy transaction hash' })).toBeTruthy();
    await fireEvent.press(screen.getByTestId('activity-menu'));
    expect(screen.queryByText('View on Gnoscan')).toBeNull();
    expect(openURL).not.toHaveBeenCalled();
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
      activity: { ...ACTIVITY, to: RECIPIENT, networkFee: { value: '1000', denom: 'ugnot' }, timestamp: '2026-09-18T14:29:00' },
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
    expect(screen.getByText('Transaction ID')).toBeTruthy();
    expect(screen.getByText('GnoSwap')).toBeTruthy();
    expect(screen.getByText('September 18, 2026 · 2:29 PM')).toBeTruthy();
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
    expect(getSwap).toHaveBeenCalledWith('ABC', NETWORK, 'SWAP');
  });

  it('fills in a swap whose transaction detail the API had not filled in yet while the screen stays open', async () => {
    jest.useFakeTimers();

    try {
      const getSwap = jest.fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValue({ sent: { value: '1000000', denom: 'ugnot' }, received: { value: '4550753', denom: 'gno.land/r/gnoswap/gns.GNS' } });
      const swap: Activity = { hash: 'ABC', type: 'SWAP', typeName: 'Swap', title: 'Swapped', status: 'SUCCESS', direction: 'none' };

      await setup({ tokens: [GNOT, GNS], activity: swap, services: { activityService: { getSwap } } });
      await waitFor(() => expect(getSwap).toHaveBeenCalledTimes(1));
      expect(screen.queryByText('4.550753 GNS')).toBeNull();

      await act(async () => {
        await jest.advanceTimersByTimeAsync(60_000);
      });
      expect(await screen.findByText('4.550753 GNS')).toBeTruthy();
      expect(getSwap).toHaveBeenCalledTimes(2);
    }
    finally {
      jest.useRealTimers();
    }
  });

  it('loads an unwrap from the detail and shows it without a provider', async () => {
    const getSwap = jest.fn(async () => ({ sent: { value: '1000000', denom: 'gno.land/r/gnoswap/gns.GNS' }, received: { value: '1000000', denom: 'ugnot' } }));
    const unwrap: Activity = { hash: 'ABC', type: 'UNWRAP', typeName: 'Unwrap', title: 'Unwrapped', status: 'SUCCESS', direction: 'none' };

    await setup({ tokens: [GNOT, GNS], activity: unwrap, services: { activityService: { getSwap } } });

    expect(await screen.findByText('1 GNS')).toBeTruthy();
    expect(screen.getByText('Unwrapped')).toBeTruthy();
    expect(screen.getByText('Transaction ID')).toBeTruthy();
    expect(screen.queryByText('GnoSwap')).toBeNull();
    expect(getSwap).toHaveBeenCalledWith('ABC', NETWORK, 'UNWRAP');
  });

  it('names a known recipient and keeps the full address copyable', async () => {
    await setup({ activity: { ...ACTIVITY, to: MY_ADDRESS, from: RECIPIENT } });

    expect(screen.getByText('To')).toBeTruthy();
    expect(screen.getByText('Savings')).toBeTruthy();
    expect(screen.queryByText('Transaction ID')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Copy to address' }));
    expect(Clipboard.setString).toHaveBeenCalledWith(MY_ADDRESS);

    await fireEvent.press(screen.getByText('Show more'));
    expect(screen.getByText('g1jg8m...fvsqf5')).toBeTruthy();
  });

  it('opens the help page from the menu', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);

    await setup();
    await fireEvent.press(screen.getByTestId('activity-menu'));
    await fireEvent.press(screen.getByText('Get help'));

    expect(openURL).toHaveBeenCalledWith(ADENA_LINKS.help);
  });
});
