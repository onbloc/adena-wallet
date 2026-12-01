import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import { AddWalletScreen } from '../../../src/containers/main/add-wallet-screen';
import { KeyringType } from '../../../src/crypto/keyring';
import { isKeyAccount, SecretImportMode } from '../../../src/domain/account';
import { useToastStore } from '../../../src/stores/toast.store';
import { renderScreen, resetStores, setupWallet, toastMessage } from '../../helpers/render-screen';
import { TEST_PASSWORD } from '../../helpers/test-container';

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

  it('derives from the first HD keyring while a view-only wallet is selected', async () => {
    const { env, account, network } = await setupWallet();

    await env.container.accountService.addWatchAccount(WATCHED, network);
    await renderScreen(AddWalletScreen, { env });
    await fireEvent.press(screen.getByTestId('add-wallet-create'));

    await waitFor(() => expect(env.container.accountService.getKeyAccounts()).toHaveLength(2));
    const current = env.container.accountService.getCurrentAccount();

    expect(isKeyAccount(current) && current.keyringId).toBe(account.keyringId);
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
    expect(navigation.replace).toHaveBeenCalledWith('ImportAccount', { mode: SecretImportMode.MNEMONIC });
    await fireEvent.press(screen.getByTestId('add-wallet-import-key'));
    expect(navigation.replace).toHaveBeenCalledWith('ImportAccount', { mode: SecretImportMode.PRIVATE_KEY });
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(navigation.goBack).toHaveBeenCalled();
  });
});
