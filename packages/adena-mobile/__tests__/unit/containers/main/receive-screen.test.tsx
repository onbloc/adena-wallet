import Clipboard from '@react-native-clipboard/clipboard';
import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ReceiveScreen } from '../../../../src/containers/main/receive-screen';
import { useToastStore } from '../../../../src/stores/toast.store';
import { ACCOUNT, createWrapper, NETWORK } from '../../../helpers/query-wrapper';

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const ADDRESS = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

const setup = async (params?: Record<string, unknown>) => {
  const { Wrapper } = createWrapper({
    accountService: { getCurrentAccount: () => ACCOUNT, getAccounts: () => [ACCOUNT], getAddress: () => ADDRESS },
    networkService: { getCurrentNetwork: () => NETWORK, getNetworks: () => [NETWORK] },
  });
  const navigation = { goBack: jest.fn(), replace: jest.fn() };
  const Screen = ReceiveScreen as unknown as React.ComponentType<{ navigation: unknown; route: unknown }>;

  await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <Wrapper><Screen navigation={navigation} route={{ key: 'Receive', name: 'Receive', params }} /></Wrapper>
    </SafeAreaProvider>,
  );

  return { navigation };
};

describe('ReceiveScreen', () => {
  beforeEach(() => useToastStore.setState({ toast: null }));
  afterEach(() => jest.restoreAllMocks());

  it('copies the address, confirms at the top and closes the sheet once', async () => {
    const { navigation } = await setup();

    await fireEvent.press(screen.getByRole('button', { name: 'Copy address' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Copy address' }));

    expect(Clipboard.setString).toHaveBeenCalledWith(ADDRESS);
    expect(useToastStore.getState().toast).toMatchObject({ message: 'Address copied', tone: 'success', placement: 'top' });
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });

  it('switches to the QR code, which names the chain with the network in the warning', async () => {
    const { navigation } = await setup();

    await fireEvent.press(screen.getByRole('button', { name: 'Show QR' }));

    expect(screen.getByText(`Only send ${NETWORK.chainName} ${NETWORK.networkName} assets to this address.`)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Scan a QR code' }));
    expect(navigation.replace).toHaveBeenCalledWith('QrScanner');
    expect(navigation.goBack).not.toHaveBeenCalled();
  });

  it('reopens the scanner with the return target it was opened with', async () => {
    const { navigation } = await setup({ view: 'qr', returnKey: 'SendNft-1' });

    await fireEvent.press(screen.getByRole('button', { name: 'Scan a QR code' }));

    expect(navigation.replace).toHaveBeenCalledTimes(1);
    expect(navigation.replace).toHaveBeenCalledWith('QrScanner', { returnKey: 'SendNft-1' });
  });

  it('opens straight on the QR code when asked', async () => {
    await setup({ view: 'qr' });

    expect(screen.getByLabelText(`QR code of ${ADDRESS}`)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Copy address' })).toBeNull();
  });
});
