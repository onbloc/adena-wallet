import { act, fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SendRecipientScreen } from '../../../../src/containers/main/send-recipient-screen';
import { SEND_NETWORK_CHANGED_NOTICE } from '../../../../src/hooks/use-send-draft-pin';
import { useSessionStore } from '../../../../src/stores/session.store';
import { useToastStore } from '../../../../src/stores/toast.store';
import { normalizeAddress } from '../../../../src/utils/address';
import { ACCOUNT, createWrapper, NETWORK } from '../../../helpers/query-wrapper';
import { createMockNavigation } from '../../../helpers/render-screen';

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const ADDRESS = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

const SAVED = 'g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj';
const SAVINGS = { ...ACCOUNT, id: 'acc-2', name: 'Savings' };
const SAVINGS_ADDRESS = 'g1q6k4hyrqf8dl2wqydahrtehfnlymxxk2lhqt5z';
// The wallet's live network; a test changes it the way a dApp request switches networks.
let currentNetwork = NETWORK;
const OTHER_NETWORK = { ...NETWORK, id: 'other', chainId: 'other' };

// Addresses the wallet remembers as recent recipients, newest first.
const setup = async (params: Record<string, unknown> = { tokenId: 'ugnot' }, recent: string[] = []) => {
  const { Wrapper } = createWrapper({
    accountService: { getCurrentAccount: () => ACCOUNT, getAccounts: () => [ACCOUNT, SAVINGS], getAddress: (item: { id: string }) => (item.id === SAVINGS.id ? SAVINGS_ADDRESS : 'g1self') },
    recentRecipientService: { getFor: () => recent },
    networkService: { getCurrentNetwork: () => currentNetwork, getNetworks: () => [NETWORK, OTHER_NETWORK] },
    addressBookService: { getEntriesFor: () => [], findByAddress: (value: string) => (value === SAVED ? { name: 'Alice' } : undefined) },
    chainRegistry: { forNetwork: () => ({ normalizeAddress: (value: string) => normalizeAddress(value, 'g') }) },
  });
  const navigation = createMockNavigation();
  const route = { key: 'SendRecipient-1', name: 'SendRecipient', params };
  const Screen = SendRecipientScreen as unknown as React.ComponentType<{ navigation: unknown; route: unknown }>;
  const tree = (routeParams: Record<string, unknown>) => (
    <SafeAreaProvider initialMetrics={metrics}>
      <Wrapper><Screen navigation={navigation} route={{ ...route, params: routeParams }} /></Wrapper>
    </SafeAreaProvider>
  );
  const view = await render(tree(params));

  return { navigation, rerender: (next: Record<string, unknown>) => view.rerender(tree(next)) };
};

describe('SendRecipientScreen', () => {
  beforeEach(() => {
    currentNetwork = NETWORK;
    useSessionStore.setState({ revision: 0 });
    useToastStore.setState({ toast: null });
  });

  it('opens the scanner with this route as the return target', async () => {
    const { navigation } = await setup();

    await fireEvent.press(screen.getByRole('button', { name: 'Scan QR code' }));
    expect(navigation.navigate).toHaveBeenCalledWith('QrScanner', { returnKey: 'SendRecipient-1' });
  });

  it('goes straight to the amount step for a valid scanned address and consumes the param', async () => {
    const { navigation, rerender } = await setup();

    await rerender({ tokenId: 'ugnot', scannedAddress: ADDRESS });

    expect(navigation.setParams).toHaveBeenCalledWith({ scannedAddress: undefined });
    expect(navigation.navigate).toHaveBeenCalledWith('SendAmount', { toAddress: ADDRESS, tokenId: 'ugnot' });
    // Coming back keeps the scanned address in the field.
    expect(screen.getByLabelText('Search name or address').props.value).toBe(ADDRESS);
  });

  it('keeps an invalid scan in the field without leaving', async () => {
    const { navigation, rerender } = await setup();

    await rerender({ tokenId: 'ugnot', scannedAddress: 'not-an-address' });

    expect(screen.getByLabelText('Search name or address').props.value).toBe('not-an-address');
    expect(navigation.navigate).not.toHaveBeenCalledWith('SendAmount', expect.anything());
  });

  it('normalizes an all-uppercase address before matching and sending', async () => {
    const { navigation } = await setup();

    await fireEvent.changeText(screen.getByLabelText('Search name or address'), ADDRESS.toUpperCase());
    await fireEvent.press(screen.getByTestId('recipient-result'));

    expect(navigation.navigate).toHaveBeenCalledWith('SendAmount', { toAddress: ADDRESS, tokenId: 'ugnot' });
  });

  it('rejects a mixed-case address', async () => {
    await setup();

    await fireEvent.changeText(screen.getByLabelText('Search name or address'), `G${ADDRESS.slice(1)}`);

    expect(screen.getByText('Enter a valid Gno.land address.')).toBeTruthy();
  });

  it('validates typed input and clears it', async () => {
    await setup();
    const input = screen.getByLabelText('Search name or address');

    await fireEvent.changeText(input, 'g1nope');
    expect(screen.getByText('Enter a valid Gno.land address.')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByLabelText('Search name or address').props.value).toBe('');
    expect(screen.queryByText('Enter a valid Gno.land address.')).toBeNull();
  });

  it('lists recent recipients, named when known, and picks them', async () => {
    // The service hands over each address once; an own wallet stays under "Your wallets" only.
    const { navigation } = await setup({ tokenId: 'ugnot' }, [ADDRESS, SAVED, 'g1self', SAVINGS_ADDRESS]);

    expect(await screen.findByText('Recent')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'g1jg8m...fvsqf5' })).toBeTruthy();
    expect(screen.getAllByText('Savings')).toHaveLength(1);
    expect(screen.getAllByRole('button').filter(node => /^(g1jg8m|Alice|Savings)/.test(node.props.accessibilityLabel ?? '')).map(node => node.props.accessibilityLabel))
      .toEqual(['g1jg8m...fvsqf5', 'Alice, g1us84...5anjlj', 'Savings, g1q6k4...lhqt5z']);
    await fireEvent.press(screen.getByRole('button', { name: 'Alice, g1us84...5anjlj' }));
    expect(navigation.navigate).toHaveBeenCalledWith('SendAmount', { toAddress: SAVED, tokenId: 'ugnot' });

    // Typing narrows the recent list too.
    await fireEvent.changeText(screen.getByLabelText('Search name or address'), 'ali');
    expect(screen.queryByRole('button', { name: 'g1jg8m...fvsqf5' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Alice, g1us84...5anjlj' })).toBeTruthy();
  });

  it('shows no recent section before anything was sent', async () => {
    await setup({ tokenId: 'ugnot' }, []);

    expect(screen.queryByText('Recent')).toBeNull();
  });

  describe('when the network changes under the send', () => {
    const switchNetwork = async (network = OTHER_NETWORK): Promise<void> => {
      currentNetwork = network;
      await act(async () => useSessionStore.getState().bumpRevision());
    };

    // A dApp request sheet covers the recipient step while it switches the network.
    const coverWithDappRequest = (navigation: ReturnType<typeof createMockNavigation>): void => {
      navigation.isFocused.mockReturnValue(false);
      navigation.getState.mockReturnValue({ routes: [{ key: 'SendRecipient-1', name: 'SendRecipient' }, { key: 'DappRequest-1', name: 'DappRequest' }] });
    };

    it('closes the send flow with a notice once back on top', async () => {
      const { navigation } = await setup();

      coverWithDappRequest(navigation);
      await switchNetwork();
      expect(navigation.popTo).not.toHaveBeenCalled();

      navigation.isFocused.mockReturnValue(true);
      await act(async () => navigation.emit('focus'));

      expect(navigation.popTo.mock.calls).toEqual([['Main', { screen: 'Wallet' }]]);
      expect(useToastStore.getState().toast?.message).toBe(SEND_NETWORK_CHANGED_NOTICE);
    });

    it('does not carry a recipient typed for the previous network to the amount step', async () => {
      const { navigation } = await setup();

      coverWithDappRequest(navigation);
      await fireEvent.changeText(screen.getByLabelText('Search name or address'), ADDRESS);
      await switchNetwork();
      await fireEvent.press(screen.getByTestId('recipient-result'));

      expect(navigation.navigate).not.toHaveBeenCalledWith('SendAmount', expect.anything());
    });

    it('does not forward a scan that lands after the switch', async () => {
      const { navigation, rerender } = await setup();

      coverWithDappRequest(navigation);
      await switchNetwork();
      await rerender({ tokenId: 'ugnot', scannedAddress: ADDRESS });

      expect(navigation.navigate).not.toHaveBeenCalledWith('SendAmount', expect.anything());
    });

    it('does not forward a recipient picked after the switch but before the screen re-rendered', async () => {
      const { navigation } = await setup();

      await fireEvent.changeText(screen.getByLabelText('Search name or address'), ADDRESS);
      currentNetwork = OTHER_NETWORK;
      await fireEvent.press(screen.getByTestId('recipient-result'));

      expect(navigation.navigate).not.toHaveBeenCalledWith('SendAmount', expect.anything());
    });

    it('stays closed when the network switches back before the screen is on top again', async () => {
      const { navigation } = await setup();

      coverWithDappRequest(navigation);
      await fireEvent.changeText(screen.getByLabelText('Search name or address'), ADDRESS);
      await switchNetwork();
      await switchNetwork(NETWORK);
      await fireEvent.press(screen.getByTestId('recipient-result'));

      expect(navigation.navigate).not.toHaveBeenCalledWith('SendAmount', expect.anything());
      navigation.isFocused.mockReturnValue(true);
      await act(async () => navigation.emit('focus'));
      expect(navigation.popTo.mock.calls).toEqual([['Main', { screen: 'Wallet' }]]);
    });

    it('keeps forwarding recipients while the network is unchanged', async () => {
      const { navigation } = await setup();

      await act(async () => useSessionStore.getState().bumpRevision());
      await fireEvent.changeText(screen.getByLabelText('Search name or address'), ADDRESS);
      await fireEvent.press(screen.getByTestId('recipient-result'));

      expect(navigation.navigate).toHaveBeenCalledWith('SendAmount', { toAddress: ADDRESS, tokenId: 'ugnot' });
      expect(navigation.popTo).not.toHaveBeenCalled();
    });
  });
});
