import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import { AccountSettingsScreen } from '../../../src/containers/main/account-settings-screen';
import { KeyringType } from '../../../src/crypto/keyring';
import { AI_SESSION_STORAGE_KEY } from '../../../src/migration/storage-keys';
import { SecureKey } from '../../../src/security/secure-keys';
import { writeJson } from '../../../src/storage/key-value-store';
import { renderScreen, resetStores, setupWallet, toastMessage } from '../../helpers/render-screen';
import { TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

const PRIVATE_KEY = '01'.repeat(32);

describe('AccountSettingsScreen', () => {
  beforeEach(resetStores);

  it('opens Edit profile for renaming', async () => {
    const { env, account } = await setupWallet();
    const { navigation } = await renderScreen(AccountSettingsScreen, { env, params: { accountId: account.id } });

    await fireEvent.press(screen.getByRole('button', { name: 'Edit profile' }));
    expect(navigation.navigate).toHaveBeenCalledWith('EditProfile', { accountId: account.id });
  });

  it('counts and opens only this account\'s connections', async () => {
    const { env, account, network } = await setupWallet();

    env.container.connectedAppService.touch('https://a.example', { name: 'A' }, account.id, network.id);
    env.container.connectedAppService.touch('https://b.example', { name: 'B' }, 'other-account', network.id);
    const { navigation } = await renderScreen(AccountSettingsScreen, { env, params: { accountId: account.id } });

    expect(screen.queryByRole('button', { name: 'Recovery phrase' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Connections, 1' }));
    expect(navigation.navigate).toHaveBeenCalledWith('ConnectedApps', { accountId: account.id });
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('hides removal for the last account', async () => {
    const { env, account } = await setupWallet();

    await renderScreen(AccountSettingsScreen, { env, params: { accountId: account.id } });
    expect(screen.queryByRole('button', { name: 'Remove wallet' })).toBeNull();
  });

  it('warns an Onyx session owner, then removes the imported wallet and local session only after backup acknowledgement and the correct password', async () => {
    const { env, network } = await setupWallet();
    const { accountService, connectedAppService, walletService } = env.container;
    const imported = await walletService.importPrivateKey(PRIVATE_KEY, 'Imported');
    const address = accountService.getAddress(imported, network);

    writeJson(env.keyValueStore, AI_SESSION_STORAGE_KEY, {
      accountId: imported.id,
      masterAddress: address,
      expiresAt: Math.floor(Date.now() / 1000) + 900,
      state: 'active',
    });
    await env.secureStore.setItem(SecureKey.AI_SESSION_KEY, 'local session key');
    connectedAppService.touch('https://a.example', { name: 'A' }, imported.id, network.id);
    env.gno.state.balances[address] = '2500000ugnot';
    await walletService.enableTransactionBiometrics({ title: 'Turn on' });

    const { navigation } = await renderScreen(AccountSettingsScreen, { env, params: { accountId: imported.id } });

    await fireEvent.press(screen.getByRole('button', { name: 'Remove wallet' }));
    expect(screen.getByText(/does not revoke the session on-chain/)).toBeTruthy();
    expect(screen.queryByTestId('remove-wallet-continue')).toBeNull();
    expect(screen.queryByTestId('password-sheet-input')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('remove-wallet-continue')).toBeNull();
    expect(accountService.getAccount(imported.id)).toEqual(imported);
    expect(await env.secureStore.hasItem(SecureKey.AI_SESSION_KEY)).toBe(true);

    await fireEvent.press(screen.getByRole('button', { name: 'Remove wallet' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('You’re removing Imported', undefined, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByText('This will remove your wallet from this device along with your private key.')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('remove-wallet-continue'));

    expect(await screen.findByText('You’re removing your private key', undefined, { timeout: 3000 })).toBeTruthy();
    expect(await screen.findByText(`2.5 ${network.nativeToken.symbol}`)).toBeTruthy();
    expect(screen.getByTestId('remove-wallet-confirm')).toBeDisabled();
    await fireEvent.press(screen.getByRole('checkbox', { name: 'I backed up my private key' }));
    await fireEvent.press(screen.getByTestId('remove-wallet-confirm'));

    // Transaction biometrics alone cannot authorize removing a wallet.
    const input = await screen.findByTestId('password-sheet-input', undefined, { timeout: 3000 });

    // The footer button carries the same label; the sheet's comes last.
    const confirm = () => screen.getAllByRole('button', { name: 'Remove wallet' }).at(-1)!;

    await fireEvent.changeText(input, 'wrong password');
    await fireEvent.press(confirm());
    expect(await screen.findByText('Incorrect password.')).toBeTruthy();
    expect(navigation.popToTop).not.toHaveBeenCalled();
    expect(await env.secureStore.hasItem(SecureKey.AI_SESSION_KEY)).toBe(true);

    await fireEvent.changeText(input, TEST_PASSWORD);
    await fireEvent.press(confirm());

    await waitFor(() => expect(navigation.popToTop).toHaveBeenCalled());
    expect(toastMessage()).toBe('Wallet removed');
    expect(accountService.getKeyAccounts().map(item => item.keyringType)).toEqual([KeyringType.HD_WALLET]);
    expect(connectedAppService.getConnectedApps()).toEqual([]);
    expect(await env.secureStore.hasItem(SecureKey.AI_SESSION_KEY)).toBe(false);

    env.secureStore.biometricOutcome = 'cancel';
    await expect(walletService.confirmTransactionBiometrics({ title: 'Confirm transaction' })).rejects.toMatchObject({ code: 'BIOMETRICS_CANCELED' });
  });

  it('removes with biometrics from the sheet when biometric unlock is on', async () => {
    const { env } = await setupWallet();
    const imported = await env.container.walletService.importPrivateKey(PRIVATE_KEY, 'Imported');

    await env.container.walletService.enableBiometricUnlock(TEST_PASSWORD);
    const { navigation } = await renderScreen(AccountSettingsScreen, { env, params: { accountId: imported.id } });

    await fireEvent.press(screen.getByRole('button', { name: 'Remove wallet' }));
    await fireEvent.press(await screen.findByTestId('remove-wallet-continue'));
    await fireEvent.press(await screen.findByRole('checkbox', { name: 'I backed up my private key' }, { timeout: 3000 }));
    await fireEvent.press(screen.getByTestId('remove-wallet-confirm'));

    await waitFor(() => expect(navigation.popToTop).toHaveBeenCalled());
    expect(screen.queryByTestId('password-sheet-input')).toBeNull();
    expect(env.container.accountService.getKeyAccounts()).toHaveLength(1);
  });

  it('skips the backup step when other wallets keep the recovery phrase', async () => {
    const { env, account } = await setupWallet();
    const second = await env.container.accountService.createAccount(account.keyringId, KeyringType.HD_WALLET);

    await env.container.walletService.enableBiometricUnlock(TEST_PASSWORD);
    const { navigation } = await renderScreen(AccountSettingsScreen, { env, params: { accountId: second.id } });

    await fireEvent.press(screen.getByRole('button', { name: 'Remove wallet' }));
    expect(await screen.findByText('This will remove your wallet from this device. Your recovery phrase stays for the other wallets made from it.')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('remove-wallet-continue'));

    await waitFor(() => expect(navigation.popToTop).toHaveBeenCalled());
    expect(screen.queryByText('You’re removing your recovery phrase')).toBeNull();
    expect(env.container.accountService.getKeyAccounts().map(item => item.id)).toEqual([account.id]);
    // The phrase is still in the vault for the remaining account.
    expect(await env.container.walletService.revealMnemonic(account.keyringId, TEST_PASSWORD)).toBe(TEST_MNEMONIC);
  });

  it('falls back to the password when biometrics are cancelled', async () => {
    const { env } = await setupWallet();
    const imported = await env.container.walletService.importPrivateKey(PRIVATE_KEY, 'Imported');

    await env.container.walletService.enableBiometricUnlock(TEST_PASSWORD);
    env.secureStore.biometricOutcome = 'cancel';
    const { navigation } = await renderScreen(AccountSettingsScreen, { env, params: { accountId: imported.id } });

    await fireEvent.press(screen.getByRole('button', { name: 'Remove wallet' }));
    await fireEvent.press(await screen.findByTestId('remove-wallet-continue'));
    await fireEvent.press(await screen.findByRole('checkbox', { name: 'I backed up my private key' }, { timeout: 3000 }));
    await fireEvent.press(screen.getByTestId('remove-wallet-confirm'));

    expect(await screen.findByTestId('password-sheet-input', undefined, { timeout: 3000 })).toBeTruthy();
    expect(navigation.popToTop).not.toHaveBeenCalled();
    expect(env.container.accountService.getKeyAccounts()).toHaveLength(2);
  });

  it('asks for the backup acknowledgement again after the password step is cancelled', async () => {
    const { env } = await setupWallet();
    const imported = await env.container.walletService.importPrivateKey(PRIVATE_KEY, 'Imported');
    const { navigation } = await renderScreen(AccountSettingsScreen, { env, params: { accountId: imported.id } });
    const startRemoval = async (): Promise<void> => {
      await fireEvent.press(screen.getAllByRole('button', { name: 'Remove wallet' })[0]);
      await fireEvent.press(await screen.findByTestId('remove-wallet-continue', undefined, { timeout: 3000 }));
      expect(await screen.findByRole('checkbox', { name: 'I backed up my private key' }, { timeout: 3000 })).not.toBeChecked();
      expect(screen.getByTestId('remove-wallet-confirm')).toBeDisabled();
    };

    await startRemoval();
    await fireEvent.press(screen.getByRole('checkbox', { name: 'I backed up my private key' }));
    await fireEvent.press(screen.getByTestId('remove-wallet-confirm'));
    await screen.findByTestId('password-sheet-input', undefined, { timeout: 3000 });
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByTestId('password-sheet-input')).toBeNull());

    // A new attempt after cancelling at the password step.
    await startRemoval();
    expect(navigation.popToTop).not.toHaveBeenCalled();
    expect(env.container.accountService.getKeyAccounts()).toHaveLength(2);
  });

  it('renders nothing for an unknown account', async () => {
    const { env } = await setupWallet();

    await renderScreen(AccountSettingsScreen, { env, params: { accountId: 'missing' } });
    expect(screen.queryByText('Account settings')).toBeNull();
  });

  it('removes a view-only wallet after a confirmation, without a password', async () => {
    const { env, account, network } = await setupWallet();
    const watch = await env.container.accountService.addWatchAccount('g1manfred47kzduec920z88wfr64ylksmdcedlf5', network, 'moul');
    const { navigation } = await renderScreen(AccountSettingsScreen, { env, params: { accountId: watch.id } });

    expect(screen.queryByRole('button', { name: /^Connections/ })).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Remove wallet' }));
    expect(screen.getByText('Remove view-only wallet?')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(navigation.popToTop).toHaveBeenCalled());
    expect(env.container.accountService.getAccounts().map(item => item.id)).toEqual([account.id]);
    expect(toastMessage()).toBe('View-only wallet removed');
  });

  it('keeps the last signing account even when view-only wallets remain', async () => {
    const { env, account, network } = await setupWallet();

    await env.container.accountService.addWatchAccount('g1manfred47kzduec920z88wfr64ylksmdcedlf5', network);
    await renderScreen(AccountSettingsScreen, { env, params: { accountId: account.id } });

    expect(screen.queryByRole('button', { name: 'Remove wallet' })).toBeNull();
  });
});
