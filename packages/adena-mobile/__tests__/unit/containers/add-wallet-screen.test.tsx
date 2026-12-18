import { toHex } from '@cosmjs/encoding';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

import { AddWalletScreen } from '../../../src/containers/main/add-wallet-screen';
import { deriveKeyPair } from '../../../src/crypto/key-pair';
import { KeyringType } from '../../../src/crypto/keyring';
import { mnemonicToSeed } from '../../../src/crypto/mnemonic';
import { isKeyAccount, SecretImportMode } from '../../../src/domain/account';
import { useToastStore } from '../../../src/stores/toast.store';
import { renderScreen, resetStores, setupWallet, toastMessage } from '../../helpers/render-screen';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

const PRIVATE_KEY = '01'.repeat(32);
const WATCHED = 'g1manfred47kzduec920z88wfr64ylksmdcedlf5';

describe('AddWalletScreen', () => {
  beforeEach(resetStores);

  it('derives a new account from the current HD keyring', async () => {
    const { env, account } = await setupWallet();
    const { navigation } = await renderScreen(AddWalletScreen, { env });

    await fireEvent.press(screen.getByTestId('add-wallet-create'));

    await waitFor(() => expect(env.container.accountService.getAccounts()).toHaveLength(2));
    const created = env.container.accountService.getCurrentAccount();

    expect(created?.id).not.toBe(account.id);
    expect(isKeyAccount(created) && created.keyringId).toBe(account.keyringId);
    expect(toastMessage()).toBe(`${created?.name} added`);
    expect(useToastStore.getState().toast?.tone).toBe('success');
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });

  it('keeps the current account while a dApp request is open, then selects the new one and closes', async () => {
    const { env, account } = await setupWallet();
    const { navigation } = await renderScreen(AddWalletScreen, { env });

    navigation.isFocused.mockReturnValue(false);
    navigation.getState.mockReturnValue({ routes: [{ key: 'test-route', name: 'AddWallet' }, { key: 'dapp', name: 'DappRequest' }] });
    await fireEvent.press(screen.getByTestId('add-wallet-create'));

    await waitFor(() => expect(env.container.accountService.getAccounts()).toHaveLength(2));
    expect(env.container.accountService.getCurrentAccount()?.id).toBe(account.id);
    expect(navigation.goBack).not.toHaveBeenCalled();

    navigation.isFocused.mockReturnValue(true);
    await act(async () => navigation.emit('focus'));

    expect(env.container.accountService.getCurrentAccount()?.id).not.toBe(account.id);
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });

  it('derives from the first HD keyring while a view-only wallet is selected', async () => {
    const { env, account, network } = await setupWallet();

    await env.container.accountService.addWatchAccount(WATCHED, network);
    await renderScreen(AddWalletScreen, { env });
    await fireEvent.press(screen.getByTestId('add-wallet-create'));

    await waitFor(() => expect(env.container.accountService.getKeyAccounts()).toHaveLength(2));
    const current = env.container.accountService.getCurrentAccount();

    expect(isKeyAccount(current) && current.keyringId).toBe(account.keyringId);
  });

  it('adds the next phrase account when the following index was imported as a private key', async () => {
    const env = createTestContainer();
    const first = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD, hdIndexes: [1] });

    await env.container.walletService.importPrivateKey(toHex(deriveKeyPair(await mnemonicToSeed(TEST_MNEMONIC), 0).privateKey));
    env.container.accountService.selectAccount(first.id);
    const { navigation } = await renderScreen(AddWalletScreen, { env });

    await fireEvent.press(screen.getByTestId('add-wallet-create'));

    await waitFor(() => expect(env.container.accountService.getKeyAccounts()).toHaveLength(3));
    const created = env.container.accountService.getCurrentAccount();

    expect(isKeyAccount(created) && [created.keyringId, created.hdIndex]).toEqual([first.keyringId, 2]);
    expect(useToastStore.getState().toast?.tone).toBe('success');
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });

  it('sends the user to import a phrase when there is no HD keyring', async () => {
    const { env, account } = await setupWallet();

    await env.container.walletService.importPrivateKey(PRIVATE_KEY, 'Imported');
    await env.container.walletService.removeAccount(account.id, TEST_PASSWORD);
    expect(env.container.accountService.getKeyAccounts().every(item => item.keyringType === KeyringType.PRIVATE_KEY)).toBe(true);
    const { navigation } = await renderScreen(AddWalletScreen, { env });

    await fireEvent.press(screen.getByTestId('add-wallet-create'));
    expect(navigation.replace).toHaveBeenCalledWith('ImportAccount', { mode: SecretImportMode.MNEMONIC });
  });

  it('shows a toast when the account cannot be created', async () => {
    const { env } = await setupWallet();

    jest.spyOn(env.container.accountService, 'createAccount').mockRejectedValueOnce(new Error('Keyring locked'));
    await renderScreen(AddWalletScreen, { env });
    await fireEvent.press(screen.getByTestId('add-wallet-create'));

    await waitFor(() => expect(toastMessage()).toBe('Keyring locked'));
    expect(useToastStore.getState().toast?.tone).toBe('error');
  });

  it('opens the view-only and import flows and closes', async () => {
    const { env } = await setupWallet();
    const { navigation } = await renderScreen(AddWalletScreen, { env });

    await fireEvent.press(screen.getByTestId('add-wallet-view-only'));
    expect(navigation.replace).toHaveBeenCalledWith('AddWatchAccount');
    await fireEvent.press(screen.getByTestId('add-wallet-import'));
    // No mode: the import page offers both a recovery phrase and a private key.
    expect(navigation.replace).toHaveBeenLastCalledWith('ImportAccount');
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(navigation.goBack).toHaveBeenCalled();
  });
});
