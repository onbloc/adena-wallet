import { fireEvent, screen, waitFor } from '@testing-library/react-native';

import { AccountsScreen } from '../../../src/containers/main/accounts-screen';
import { useSessionStore } from '../../../src/stores/session.store';
import { renderScreen, resetStores, setupWallet } from '../../helpers/render-screen';

const WATCHED = 'g1manfred47kzduec920z88wfr64ylksmdcedlf5';

describe('AccountsScreen', () => {
  beforeEach(resetStores);

  it('lists the other wallets with their balance and switches to one', async () => {
    const { env, account, network } = await setupWallet();
    const second = await env.container.accountService.createAccount(account.keyringId, account.keyringType, 'Second');
    const watched = await env.container.accountService.addWatchAccount(WATCHED, network, 'moul');

    env.container.accountService.selectAccount(account.id);
    env.gno.state.balances[env.container.accountService.getAddress(second, network)] = '58820000ugnot';
    const { navigation } = await renderScreen(AccountsScreen, { env });
    const revision = useSessionStore.getState().revision;

    expect(screen.getByText('Switch wallet')).toBeTruthy();
    expect(screen.getByTestId('accounts-current')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('58.82 GNOT')).toBeTruthy());
    expect(screen.getAllByTestId('wallet-avatar-view-only')).toHaveLength(1);

    await fireEvent.press(screen.getByTestId(`account-${watched.id}`));
    expect(env.container.accountService.getCurrentAccount()?.id).toBe(watched.id);
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
    expect(useSessionStore.getState().revision).toBeGreaterThan(revision);
  });

  it('replaces the sheet with Add wallet or the current wallet settings', async () => {
    const { env, account } = await setupWallet();
    const { navigation } = await renderScreen(AccountsScreen, { env });

    await fireEvent.press(screen.getByRole('button', { name: 'Add wallet' }));
    expect(navigation.replace).toHaveBeenCalledWith('AddWallet');
    await fireEvent.press(screen.getByRole('button', { name: 'Wallet settings' }));
    expect(navigation.replace).toHaveBeenCalledWith('AccountSettings', { accountId: account.id });
  });
});
