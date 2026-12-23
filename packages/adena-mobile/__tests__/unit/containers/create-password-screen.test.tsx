import { QueryClient } from '@tanstack/react-query';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import { SettingsScreen } from '../../../src/containers/main/settings-screen';
import { CreatePasswordScreen } from '../../../src/containers/onboarding/create-password-screen';
import { queryKeys } from '../../../src/queries/query-keys';
import { BiometricOutcome } from '../../../src/security/memory-secure-store';
import { SecureKey } from '../../../src/security/secure-keys';
import { useOnboardingStore } from '../../../src/stores/onboarding.store';
import { SessionStatus, useSessionStore } from '../../../src/stores/session.store';
import { renderScreen, resetStores, toastMessage } from '../../helpers/render-screen';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

jest.setTimeout(30_000);

const fill = async (password: string, confirm: string): Promise<void> => {
  await fireEvent.changeText(screen.getByLabelText('Password'), password);
  await fireEvent.changeText(screen.getByLabelText('Confirm password'), confirm);
  await fireEvent.press(screen.getByRole('button', { name: 'Create wallet' }));
};

describe('CreatePasswordScreen', () => {
  beforeEach(resetStores);

  it('validates length and confirmation, clearing errors on edit', async () => {
    useOnboardingStore.setState({ mnemonic: TEST_MNEMONIC });
    const { navigation } = await renderScreen(CreatePasswordScreen);

    await fill('short', 'short');
    expect(screen.getByText('Password must be 12~256 characters')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Password'), TEST_PASSWORD);
    expect(screen.queryByText('Password must be 12~256 characters')).toBeNull();

    await fill('123456789012', '123456789012');
    expect(screen.getByText('Password is too simple.')).toBeTruthy();

    await fill(TEST_PASSWORD, 'something else');
    expect(screen.getByText('Passwords do not match')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Confirm password'), TEST_PASSWORD);
    expect(screen.queryByText('Passwords do not match')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('shows the rule a password breaks while typing, before any submit', async () => {
    useOnboardingStore.setState({ mnemonic: TEST_MNEMONIC });
    await renderScreen(CreatePasswordScreen);

    await fireEvent.changeText(screen.getByLabelText('Password'), 'short');
    expect(screen.getByTestId('password-hint')).toHaveTextContent('Password must be 12~256 characters');
    await fireEvent.changeText(screen.getByLabelText('Password'), '123456789012');
    expect(screen.getByTestId('password-hint')).toHaveTextContent('Password is too simple.');
    await fireEvent.changeText(screen.getByLabelText('Password'), TEST_PASSWORD);
    expect(screen.queryByTestId('password-hint')).toBeNull();

    await fireEvent.changeText(screen.getByLabelText('Confirm password'), TEST_PASSWORD.slice(0, 3));
    expect(screen.queryByTestId('password-confirm-hint')).toBeNull();
    await fireEvent.changeText(screen.getByLabelText('Confirm password'), `${TEST_PASSWORD}x`);
    expect(screen.getByTestId('password-confirm-hint')).toHaveTextContent('Passwords do not match');
    await fireEvent.changeText(screen.getByLabelText('Confirm password'), TEST_PASSWORD);
    expect(screen.queryByTestId('password-confirm-hint')).toBeNull();
  });

  it('returns to the start when the mnemonic is gone', async () => {
    const { navigation } = await renderScreen(CreatePasswordScreen);

    await fill(TEST_PASSWORD, TEST_PASSWORD);
    expect(navigation.popToTop).toHaveBeenCalled();
  });

  it('creates the wallet, turns on the biometric unlock chosen earlier and unlocks the session', async () => {
    useOnboardingStore.setState({ mnemonic: TEST_MNEMONIC, protectTransactions: true });
    const { env } = await renderScreen(CreatePasswordScreen);

    expect(screen.queryByRole('switch')).toBeNull();
    await fill(TEST_PASSWORD, TEST_PASSWORD);

    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    expect(useSessionStore.getState().revision).toBe(1);
    expect(useOnboardingStore.getState().mnemonic).toBeNull();
    expect(env.container.accountService.getAccounts()).toHaveLength(1);
    await expect(env.container.walletService.isBiometricUnlockEnabled()).resolves.toBe(true);
  });

  it('creates the picked accounts and writes the chosen cloud backup', async () => {
    useOnboardingStore.setState({ mnemonic: TEST_MNEMONIC, hdIndexes: [0, 2], backupPassword: 'violet orbit lantern 42' });
    const { env } = await renderScreen(CreatePasswordScreen);

    await fill(TEST_PASSWORD, TEST_PASSWORD);

    await screen.findByText('Backed up to iCloud', undefined, { timeout: 30_000 });
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    expect(env.container.accountService.getKeyAccounts().map(account => [account.hdIndex, account.name])).toEqual([[0, 'Account 1'], [2, 'Account 3']]);
    await expect(env.container.walletService.isBiometricUnlockEnabled()).resolves.toBe(true);
    expect(env.container.walletService.isTransactionBiometricsEnabled()).toBe(false);
    expect(env.container.cloudBackupService.getLocalStatus().kind).toBe('backedUp');
  });

  it('warns but still finishes when biometrics cannot be enabled', async () => {
    useOnboardingStore.setState({ mnemonic: TEST_MNEMONIC, protectTransactions: true });
    const env = createTestContainer();

    jest.spyOn(env.container.walletService, 'enableBiometricUnlock').mockRejectedValue(new Error('denied'));
    await renderScreen(CreatePasswordScreen, { env });
    await fill(TEST_PASSWORD, TEST_PASSWORD);

    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    expect(toastMessage()).toBe('Biometric unlock could not be enabled');
    await expect(env.container.walletService.isBiometricUnlockEnabled()).resolves.toBe(false);
    expect(env.container.walletService.isTransactionBiometricsEnabled()).toBe(false);
  });

  it('turns on both App access and transactions without a warning', async () => {
    useOnboardingStore.setState({ mnemonic: TEST_MNEMONIC, protectTransactions: true });
    const { env } = await renderScreen(CreatePasswordScreen);

    await fill(TEST_PASSWORD, TEST_PASSWORD);

    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    await expect(env.container.walletService.isBiometricUnlockEnabled()).resolves.toBe(true);
    expect(env.container.walletService.isTransactionBiometricsEnabled()).toBe(true);
    expect(toastMessage()).toBeUndefined();
  });

  it('shows App access as on in Settings opened right after onboarding', async () => {
    useOnboardingStore.setState({ mnemonic: TEST_MNEMONIC });
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, gcTime: Infinity } } });
    const { env, unmount } = await renderScreen(CreatePasswordScreen, { client });

    await waitFor(() => expect(client.getQueryData(queryKeys.biometric())).toMatchObject({ enabled: false }));
    await fill(TEST_PASSWORD, TEST_PASSWORD);
    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    await unmount();

    await renderScreen(SettingsScreen, { env, client });
    await fireEvent.press(await screen.findByRole('button', { name: /Face ID/ }));
    expect(await screen.findByRole('switch', { name: 'App access' })).toBeChecked();
  });

  it('keeps App access on and says transactions are off when the transactions prompt is cancelled', async () => {
    useOnboardingStore.setState({ mnemonic: TEST_MNEMONIC, protectTransactions: true });
    const env = createTestContainer();

    // Saving App access does not prompt here; the transactions read-back is the prompt the user cancels.
    env.secureStore.biometricOutcome = BiometricOutcome.CANCEL;
    await renderScreen(CreatePasswordScreen, { env });
    await fill(TEST_PASSWORD, TEST_PASSWORD);

    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    await expect(env.container.walletService.isBiometricUnlockEnabled()).resolves.toBe(true);
    expect(env.container.walletService.isTransactionBiometricsEnabled()).toBe(false);
    expect(toastMessage()).toBe('Face ID is on for unlocking, but not for transactions. You can turn it on in Settings.');
  });

  it('keeps App access on and says transactions are off when turning on transactions fails', async () => {
    useOnboardingStore.setState({ mnemonic: TEST_MNEMONIC, protectTransactions: true });
    const env = createTestContainer();

    const setItem = env.secureStore.setItem.bind(env.secureStore);

    jest.spyOn(env.secureStore, 'setItem').mockImplementation((key, ...rest) => key === SecureKey.TRANSACTION_BIOMETRIC
      ? Promise.reject(new Error('Keychain write failed'))
      : setItem(key, ...rest));
    await renderScreen(CreatePasswordScreen, { env });
    await fill(TEST_PASSWORD, TEST_PASSWORD);

    await waitFor(() => expect(useSessionStore.getState().status).toBe(SessionStatus.UNLOCKED));
    await expect(env.container.walletService.isBiometricUnlockEnabled()).resolves.toBe(true);
    expect(env.container.walletService.isTransactionBiometricsEnabled()).toBe(false);
    expect(toastMessage()).toBe('Face ID is on for unlocking, but not for transactions. You can turn it on in Settings.');
  });

  it('skips biometrics without hardware and surfaces creation errors', async () => {
    useOnboardingStore.setState({ mnemonic: 'not a valid phrase' });
    const env = createTestContainer();

    env.secureStore.biometryKind = null;
    await renderScreen(CreatePasswordScreen, { env });
    await fill(TEST_PASSWORD, TEST_PASSWORD);

    expect(await screen.findByText('Invalid recovery phrase')).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(useSessionStore.getState().status).toBe(SessionStatus.BOOTING);
    expect(screen.getByRole('button', { name: 'Create wallet' })).toBeTruthy();
  });
});
