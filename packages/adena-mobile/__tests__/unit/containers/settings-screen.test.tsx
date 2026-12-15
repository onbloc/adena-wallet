import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

import { AdvancedSettingsScreen } from '../../../src/containers/main/advanced-settings-screen';
import { SettingsScreen } from '../../../src/containers/main/settings-screen';
import { KeyringType } from '../../../src/crypto/keyring';
import { Spec } from '../../../src/native/NativeAdenaCloudBackup';
import { CloudBackupProvider } from '../../../src/repositories/cloud-backup/cloud-backup-store';
import { NativeCloudBackupStore } from '../../../src/repositories/cloud-backup/native-cloud-backup-store';
import { BiometricOutcome } from '../../../src/security/memory-secure-store';
import { SessionStatus, useSessionStore } from '../../../src/stores/session.store';
import { renderScreen, resetStores, setupWallet, toastMessage } from '../../helpers/render-screen';
import { createTestContainer, TEST_PASSWORD } from '../../helpers/test-container';

const PRIVATE_KEY = '01'.repeat(32);

describe('SettingsScreen', () => {
  beforeEach(resetStores);
  // Lets the cloud backup queries settle inside act before the next test.
  afterEach(() => act(() => new Promise<void>(resolve => setTimeout(resolve, 0))));

  describe('Face ID', () => {
    const openSheet = async (): Promise<void> => {
      await fireEvent.press(await screen.findByRole('button', { name: 'Face ID' }));
    };

    it('turns Transactions on only after biometrics pass', async () => {
      const { env } = await setupWallet();

      env.secureStore.biometricOutcome = BiometricOutcome.CANCEL;
      await renderScreen(SettingsScreen, { env });
      await openSheet();
      await fireEvent.press(screen.getByRole('switch', { name: 'Transactions' }));
      await waitFor(() => expect(screen.getByRole('switch', { name: 'Transactions' })).toBeEnabled());
      expect(env.container.walletService.isTransactionBiometricsEnabled()).toBe(false);
      expect(screen.getByRole('switch', { name: 'Transactions' })).not.toBeChecked();
      expect(toastMessage()).toBeUndefined();

      env.secureStore.biometricOutcome = BiometricOutcome.SUCCESS;
      await fireEvent.press(screen.getByRole('switch', { name: 'Transactions' }));
      await waitFor(() => expect(screen.getByRole('switch', { name: 'Transactions' })).toBeChecked());
      expect(env.container.walletService.isTransactionBiometricsEnabled()).toBe(true);
      expect(toastMessage()).toBe('Face ID turned on for transactions');
    });

    it('turns Transactions off behind the password', async () => {
      const { env } = await setupWallet();

      await env.container.walletService.enableTransactionBiometrics({ title: 'Turn on' });
      await renderScreen(SettingsScreen, { env });
      await openSheet();
      await fireEvent.press(screen.getByRole('switch', { name: 'Transactions' }));

      const input = await screen.findByTestId('password-sheet-input');

      await fireEvent.changeText(input, 'wrong password');
      await fireEvent.press(screen.getByRole('button', { name: 'Turn off' }));
      expect(await screen.findByText('Incorrect password.')).toBeTruthy();
      expect(env.container.walletService.isTransactionBiometricsEnabled()).toBe(true);

      await fireEvent.changeText(input, TEST_PASSWORD);
      await fireEvent.press(screen.getByRole('button', { name: 'Turn off' }));
      await waitFor(() => expect(env.container.walletService.isTransactionBiometricsEnabled()).toBe(false));
      expect(toastMessage()).toBe('Face ID turned off for transactions');
    });

    it('takes only the typed password to turn Transactions off, while App access still offers biometrics', async () => {
      const { env } = await setupWallet();

      await env.container.walletService.enableBiometricUnlock(TEST_PASSWORD);
      await env.container.walletService.enableTransactionBiometrics({ title: 'Turn on' });
      const readBiometricPassword = jest.spyOn(env.container.walletService, 'readBiometricPassword');

      await renderScreen(SettingsScreen, { env });
      await openSheet();
      await fireEvent.press(screen.getByRole('switch', { name: 'Transactions' }));

      const input = await screen.findByTestId('password-sheet-input');

      await act(() => new Promise<void>(resolve => setTimeout(resolve, 0)));
      expect(readBiometricPassword).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: 'Use Face ID' })).toBeNull();
      expect(env.container.walletService.isTransactionBiometricsEnabled()).toBe(true);

      await fireEvent.changeText(input, TEST_PASSWORD);
      await fireEvent.press(screen.getByRole('button', { name: 'Turn off' }));
      await waitFor(() => expect(env.container.walletService.isTransactionBiometricsEnabled()).toBe(false));
      expect(readBiometricPassword).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.queryByTestId('password-sheet-input')).toBeNull());

      // App access is turned off by the biometric prompt alone, as before.
      await openSheet();
      await fireEvent.press(await screen.findByRole('switch', { name: 'App access' }));
      await waitFor(() => expect(readBiometricPassword).toHaveBeenCalledTimes(1));
      await waitFor(async () => expect(await env.container.walletService.isBiometricUnlockEnabled()).toBe(false));
      expect(toastMessage()).toBe('Face ID turned off for app access');
    });

    it('turns App access on with the password, then biometrics', async () => {
      const { env } = await setupWallet();

      await renderScreen(SettingsScreen, { env });
      await openSheet();
      expect(screen.getByText('Require Face ID to open app.')).toBeTruthy();
      await fireEvent.press(screen.getByRole('switch', { name: 'App access' }));

      await fireEvent.changeText(await screen.findByTestId('password-sheet-input'), TEST_PASSWORD);
      await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
      await waitFor(() => expect(toastMessage()).toBe('Face ID turned on for app access'));
      expect(await env.container.walletService.isBiometricUnlockEnabled()).toBe(true);
    });

    it('leaves App access off when the biometric check fails', async () => {
      const { env } = await setupWallet();

      env.secureStore.biometricOutcome = BiometricOutcome.CANCEL;
      await renderScreen(SettingsScreen, { env });
      await openSheet();
      await fireEvent.press(screen.getByRole('switch', { name: 'App access' }));
      await fireEvent.changeText(await screen.findByTestId('password-sheet-input'), TEST_PASSWORD);
      await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));

      // The password sheet stays with the error; nothing was turned on.
      await waitFor(() => expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled());
      expect(screen.getByTestId('password-sheet-input')).toBeTruthy();
      expect(await env.container.walletService.isBiometricUnlockEnabled()).toBe(false);
      expect(toastMessage()).toBeUndefined();
    });

    it('hides the row without biometrics unless a setting is still on', async () => {
      const { env } = await setupWallet();

      env.secureStore.biometryKind = null;
      await renderScreen(SettingsScreen, { env });
      await screen.findByRole('button', { name: 'Advanced' });
      expect(screen.queryByTestId('settings-biometrics')).toBeNull();

      env.container.preferenceService.get();
      env.secureStore.biometryKind = 'face';
      await env.container.walletService.enableTransactionBiometrics({ title: 'Turn on' });
      env.secureStore.biometryKind = null;
      await renderScreen(SettingsScreen, { env });
      expect(await screen.findByRole('button', { name: 'Biometrics' })).toBeTruthy();
    });
  });

  it('persists the haptics preference', async () => {
    const { env } = await setupWallet();
    const initial = env.container.preferenceService.get().hapticsEnabled;

    await renderScreen(SettingsScreen, { env });
    await fireEvent.press(screen.getByRole('switch', { name: 'Haptic touch' }));

    expect(env.container.preferenceService.get().hapticsEnabled).toBe(!initial);
    expect(screen.getByRole('switch', { name: 'Haptic touch' }).props.accessibilityState.checked).toBe(!initial);
  });

  it('navigates from every row', async () => {
    const { env, account } = await setupWallet();
    const { navigation } = await renderScreen(SettingsScreen, { env });

    await fireEvent.press(screen.getByRole('button', { name: 'Permissions' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Recovery phrase' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Advanced' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));

    expect(navigation.navigate.mock.calls).toEqual([
      ['ConnectedApps'],
      ['RecoveryPhrase', { keyringId: account.keyringId }],
      ['AdvancedSettings'],
    ]);
    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('opens the moved rows from Advanced', async () => {
    const { env, network } = await setupWallet();
    const { navigation } = await renderScreen(AdvancedSettingsScreen, { env });

    await fireEvent.press(screen.getByRole('button', { name: 'Change password' }));
    await fireEvent.press(screen.getByRole('button', { name: `Networks, ${network.networkName}` }));
    await fireEvent.press(screen.getByRole('button', { name: 'Address book' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Reset wallet' }));

    expect(navigation.navigate.mock.calls).toEqual([['ChangePassword'], ['Networks'], ['AddressBook'], ['ResetWallet']]);
  });

  it('falls back to the first HD keyring for the recovery phrase', async () => {
    const { env, account } = await setupWallet();
    const imported = await env.container.walletService.importPrivateKey(PRIVATE_KEY, 'Imported');

    env.container.accountService.selectAccount(imported.id);
    const { navigation } = await renderScreen(SettingsScreen, { env });

    await fireEvent.press(screen.getByRole('button', { name: 'Recovery phrase' }));
    expect(navigation.navigate).toHaveBeenCalledWith('RecoveryPhrase', { keyringId: account.keyringId });
  });

  it('hides the recovery phrase without an HD keyring', async () => {
    const { env, account } = await setupWallet();

    await env.container.walletService.importPrivateKey(PRIVATE_KEY, 'Imported');
    await env.container.walletService.removeAccount(account.id, TEST_PASSWORD);
    await renderScreen(SettingsScreen, { env });

    expect(screen.queryByRole('button', { name: 'Recovery phrase' })).toBeNull();
  });

  it('locks the wallet from Advanced', async () => {
    const { env } = await setupWallet();
    const { client } = await renderScreen(AdvancedSettingsScreen, { env });
    const clear = jest.spyOn(client, 'clear');

    await fireEvent.press(screen.getByRole('button', { name: 'Lock wallet' }));

    expect(useSessionStore.getState().status).toBe(SessionStatus.LOCKED);
    expect(env.container.keyringSession.isUnlocked()).toBe(false);
    expect(clear).toHaveBeenCalled();
  });

  it('opens the cloud backup and flags an outdated one', async () => {
    const { env, account } = await setupWallet();
    const { navigation } = await renderScreen(SettingsScreen, { env });

    await fireEvent.press(await screen.findByRole('button', { name: 'iCloud backup' }));
    expect(navigation.navigate).toHaveBeenCalledWith('CloudBackup');

    await env.container.cloudBackupService.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: 'violet orbit lantern 42', confirmPassword: 'violet orbit lantern 42' });
    await env.container.accountService.createAccount(account.keyringId, KeyringType.HD_WALLET);
    await renderScreen(SettingsScreen, { env });
    expect(await screen.findByRole('button', { name: 'iCloud backup, Out of date' })).toBeTruthy();
  });

  // Drive access is asked for on tap, so neither a missing grant nor a missing backup hides the row.
  it('shows the Google Drive row before access is granted and before any backup exists', async () => {
    const drive = await setupWallet(createTestContainer({ cloudBackup: { provider: 'google-drive', requiresSignIn: true } }));
    const { navigation } = await renderScreen(SettingsScreen, { env: drive.env });

    await fireEvent.press(await screen.findByRole('button', { name: 'Google Drive backup' }));
    expect(navigation.navigate).toHaveBeenCalledWith('CloudBackup');
    expect(drive.env.cloudBackupStore.signInCalls).toBe(0);
    expect(drive.env.cloudBackupStore.files.size).toBe(0);
  });

  it('shows the Google Drive row whenever the native module reports Play services', async () => {
    const native = {
      isAvailable: jest.fn(async () => true),
      signIn: jest.fn(),
      list: jest.fn(async () => {
        throw Object.assign(new Error('not granted'), { code: 'E_NOT_SIGNED_IN' });
      }),
      read: jest.fn(),
      write: jest.fn(),
      remove: jest.fn(),
    } as unknown as Spec;
    const { env } = await setupWallet(createTestContainer({ cloudBackupStoreOverride: new NativeCloudBackupStore(native, CloudBackupProvider.GOOGLE_DRIVE) }));

    await renderScreen(SettingsScreen, { env });
    expect(await screen.findByRole('button', { name: 'Google Drive backup' })).toBeTruthy();
    expect(native.signIn).not.toHaveBeenCalled();
  });

  it('labels the row for Google Drive and hides it when the cloud is unavailable', async () => {
    const drive = await setupWallet(createTestContainer({ cloudBackup: { provider: 'google-drive' } }));

    await renderScreen(SettingsScreen, { env: drive.env });
    expect(await screen.findByRole('button', { name: 'Google Drive backup' })).toBeTruthy();

    const { env } = await setupWallet(createTestContainer({ cloudBackup: { available: false } }));

    await renderScreen(SettingsScreen, { env });
    await screen.findByRole('button', { name: 'Advanced' });
    expect(screen.queryByText('iCloud backup')).toBeNull();
  });
});
