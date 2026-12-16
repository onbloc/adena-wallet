import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AccountSettingsScreen } from '../../../../src/containers/main/account-settings-screen';
import { BiometryKind } from '../../../../src/security/secure-store';
import { ACCOUNT, createWrapper, NETWORK } from '../../../helpers/query-wrapper';

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

describe('AccountSettingsScreen', () => {
  it('opens the edit profile page for the account', async () => {
    const { Wrapper } = createWrapper({
      accountService: { getCurrentAccount: () => ACCOUNT, getAccounts: () => [ACCOUNT], getAddress: () => 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5' },
      networkService: { getCurrentNetwork: () => NETWORK, getNetworks: () => [NETWORK] },
      connectedAppService: { getConnectedApps: () => [] },
      cloudBackupService: { isAvailable: async () => false },
      walletService: {},
    });
    const navigation = { goBack: jest.fn(), navigate: jest.fn(), popToTop: jest.fn(), isFocused: () => true, addListener: () => () => undefined };
    const Screen = AccountSettingsScreen as unknown as React.ComponentType<{ navigation: unknown; route: unknown }>;

    await render(
      <SafeAreaProvider initialMetrics={metrics}>
        <Wrapper><Screen navigation={navigation} route={{ key: 'AccountSettings', name: 'AccountSettings', params: { accountId: ACCOUNT.id } }} /></Wrapper>
      </SafeAreaProvider>,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Edit profile' }));

    expect(navigation.navigate).toHaveBeenCalledWith('EditProfile', { accountId: ACCOUNT.id });

    // Connected apps, scoped to this account.
    await fireEvent.press(screen.getByRole('button', { name: 'Connections, 0' }));
    expect(navigation.navigate).toHaveBeenLastCalledWith('ConnectedApps', { accountId: ACCOUNT.id });
  });

  it('removes a wallet sharing its phrase with biometrics right from the first sheet', async () => {
    const OTHER = { ...ACCOUNT, id: 'acc-2', name: 'B' };
    const walletService = {
      removeAccount: jest.fn(async () => undefined),
      readBiometricPassword: jest.fn(async () => 'escrowed'),
      getBiometryKind: jest.fn(async () => BiometryKind.FINGERPRINT),
      isBiometricUnlockEnabled: jest.fn(async () => true),
    };
    const { Wrapper } = createWrapper({
      accountService: { getCurrentAccount: () => ACCOUNT, getAccounts: () => [ACCOUNT, OTHER], getAddress: () => 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5' },
      networkService: { getCurrentNetwork: () => NETWORK, getNetworks: () => [NETWORK] },
      connectedAppService: { getConnectedApps: () => [] },
      cloudBackupService: { isAvailable: async () => false },
      balanceService: { getNativeBalance: async () => ({ amount: '0', decimals: 6, symbol: 'GNOT' }) },
      walletService,
      aiSessionService: { hasUnexpiredSession: () => false },
    });
    const navigation = { goBack: jest.fn(), navigate: jest.fn(), popToTop: jest.fn(), isFocused: () => true, addListener: () => () => undefined };
    const Screen = AccountSettingsScreen as unknown as React.ComponentType<{ navigation: unknown; route: unknown }>;

    await render(
      <SafeAreaProvider initialMetrics={metrics}>
        <Wrapper><Screen navigation={navigation} route={{ key: 'AccountSettings', name: 'AccountSettings', params: { accountId: ACCOUNT.id } }} /></Wrapper>
      </SafeAreaProvider>,
    );
    await act(async () => undefined);
    await act(async () => {
      await fireEvent.press(screen.getByRole('button', { name: 'Remove wallet' }));
    });
    // Both accounts come from one phrase, so nothing secret leaves the device and no backup step follows.
    await fireEvent.press(await screen.findByTestId('remove-wallet-continue'));

    await waitFor(() => expect(walletService.removeAccount).toHaveBeenCalledWith(ACCOUNT.id, 'escrowed'));
    expect(walletService.readBiometricPassword).toHaveBeenCalledWith(expect.objectContaining({ title: 'Remove wallet' }));
    expect(navigation.popToTop).toHaveBeenCalledTimes(1);
  });
});
