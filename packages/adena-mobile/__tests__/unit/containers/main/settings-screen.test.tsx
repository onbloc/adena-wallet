import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Linking } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SettingsScreen } from '../../../../src/containers/main/settings-screen';
import { AppError, AppErrorCode } from '../../../../src/core/errors';
import { DEFAULT_PREFERENCES, StoragePreferenceRepository } from '../../../../src/repositories/preference.repository';
import { BiometryKind } from '../../../../src/security/secure-store';
import { PreferenceService } from '../../../../src/services/preference.service';
import { MemoryKeyValueStore } from '../../../../src/storage/memory-key-value-store';
import { ACCOUNT, createWrapper, NETWORK } from '../../../helpers/query-wrapper';

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const ADDRESS = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

// A device with biometrics available, so a biometric row would be offered if Settings had one.
const createWalletService = () => {
  let enabled = false;

  return {
    lock: jest.fn(),
    getBiometryKind: jest.fn(async () => BiometryKind.FACE),
    isBiometricUnlockEnabled: jest.fn(async () => enabled),
    enableBiometricUnlock: jest.fn(async (password: string) => {
      if (password !== 'secret') {
        throw new AppError(AppErrorCode.INVALID_PASSWORD, 'Invalid password');
      }

      enabled = true;
    }),
    disableBiometricUnlock: jest.fn(async () => {
      enabled = false;
    }),
    isTransactionBiometricsEnabled: jest.fn(() => false),
  };
};

const setup = async (walletService: Record<string, unknown> = { lock: jest.fn(), isTransactionBiometricsEnabled: () => false }) => {
  const store = new MemoryKeyValueStore();
  const preferenceService = new PreferenceService(new StoragePreferenceRepository(store));
  const { Wrapper } = createWrapper({
    cloudBackupService: { isAvailable: async () => false, getLocalStatus: () => null, provider: 'icloud' },
    accountService: { getCurrentAccount: () => ACCOUNT, getAccounts: () => [ACCOUNT], getAddress: () => ADDRESS },
    networkService: { getCurrentNetwork: () => NETWORK, getNetworks: () => [NETWORK] },
    connectedAppService: { getConnectedApps: () => [] },
    walletService,
    preferenceService,
  });
  const navigation = { goBack: jest.fn(), navigate: jest.fn(), addListener: jest.fn(() => jest.fn()) };
  const Screen = SettingsScreen as unknown as React.ComponentType<{ navigation: unknown; route: unknown }>;

  await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <Wrapper><Screen navigation={navigation} route={{ key: 'Settings', name: 'Settings' }} /></Wrapper>
    </SafeAreaProvider>,
  );

  return { navigation, preferenceService, store };
};

describe('SettingsScreen', () => {
  it('opens account settings from the header, Permissions and Advanced', async () => {
    const { navigation } = await setup();

    await fireEvent.press(screen.getByRole('button', { name: 'A, g1jg8m...fvsqf5' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Permissions' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Advanced' }));

    expect(navigation.navigate.mock.calls).toEqual([
      ['AccountSettings', { accountId: ACCOUNT.id }],
      ['ConnectedApps'],
      ['AdvancedSettings'],
    ]);
  });

  it('opens the notification settings from the Notifications row', async () => {
    const { navigation } = await setup();

    await fireEvent.press(screen.getByTestId('settings-notifications'));

    expect(navigation.navigate).toHaveBeenCalledWith('NotificationSettings');
  });

  it('opens help and the About links in the browser', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);

    await setup();

    await fireEvent.press(screen.getByTestId('settings-help'));
    await fireEvent.press(screen.getByTestId('settings-about'));
    await fireEvent.press(screen.getByTestId('settings-privacy-policy'));
    await fireEvent.press(screen.getByTestId('settings-about'));
    await fireEvent.press(screen.getByTestId('settings-terms'));

    expect(openURL.mock.calls).toEqual([
      ['https://docs.adena.app/resources/faq'],
      ['https://adena.app/privacy'],
      ['https://adena.app/terms'],
    ]);
    openURL.mockRestore();
  });

  it('persists the theme picked in the sheet and shows it on the row', async () => {
    const { preferenceService, store } = await setup();

    expect(screen.getByRole('button', { name: 'Theme, Auto' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Theme, Auto' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Dark, Always use dark theme.' }));

    expect(preferenceService.get().theme).toBe('dark');
    expect(new StoragePreferenceRepository(store).get().theme).toBe('dark');
    expect(screen.getByRole('button', { name: 'Theme, Dark' })).toBeTruthy();
  });

  it('persists currency and language picks', async () => {
    const { preferenceService } = await setup();
    const update = jest.spyOn(preferenceService, 'update');

    await fireEvent.press(screen.getByRole('button', { name: 'Local currency, USD' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'United States Dollar, USD' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Language, English' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'English' }));

    expect(update.mock.calls).toEqual([[{ currency: 'USD' }], [{ language: 'en' }]]);
    expect(preferenceService.get()).toEqual(expect.objectContaining({ currency: 'USD', language: 'en' }));
  });

  it('persists the balance filters and haptics', async () => {
    const { preferenceService } = await setup();

    await fireEvent.press(screen.getByRole('button', { name: 'Balances and activity' }));
    await fireEvent.press(screen.getByRole('switch', { name: 'Hide small balances' }));
    await fireEvent.press(screen.getByRole('switch', { name: 'Hide unknown tokens' }));
    await fireEvent.press(screen.getByRole('switch', { name: 'Haptic touch' }));

    expect(preferenceService.get()).toEqual({ ...DEFAULT_PREFERENCES, hideSmallBalances: false, hideUnknownTokens: false, hapticsEnabled: false });
    expect(screen.getByRole('switch', { name: 'Hide small balances' }).props.accessibilityState).toEqual(expect.objectContaining({ checked: false }));
  });

  it('offers biometric unlock in the Face ID sheet, behind the password', async () => {
    const walletService = createWalletService();

    await setup(walletService);
    await fireEvent.press(await screen.findByRole('button', { name: 'Face ID' }));
    await fireEvent.press(screen.getByRole('switch', { name: 'App access' }));
    await fireEvent.changeText(await screen.findByTestId('password-sheet-input'), 'secret');
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(walletService.enableBiometricUnlock).toHaveBeenCalledWith('secret', expect.objectContaining({ title: 'Turn on Face ID' }), { verify: true }));
  });
});
