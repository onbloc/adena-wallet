import Clipboard from '@react-native-clipboard/clipboard';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

import { AddWatchAccountScreen } from '../../../src/containers/main/add-watch-account-screen';
import { isWatchAccount } from '../../../src/domain/account';
import { buildResolveUsernameExpression } from '../../../src/repositories/chain/gno/gno-chain.repository';
import { renderScreen, resetStores, setupWallet, toastMessage } from '../../helpers/render-screen';

const WATCHED = 'g1manfred47kzduec920z88wfr64ylksmdcedlf5';

const setup = async () => {
  const wallet = await setupWallet();

  wallet.env.gno.state.evaluate = (_pkgPath, expression) => `("${expression === buildResolveUsernameExpression('moul') ? WATCHED : ''}" string)`;
  const rendered = await renderScreen(AddWatchAccountScreen, { env: wallet.env });

  return { ...wallet, ...rendered };
};

describe('AddWatchAccountScreen', () => {
  beforeEach(resetStores);

  it('adds a view-only wallet by address and returns home', async () => {
    const { env, navigation } = await setup();

    await fireEvent.changeText(screen.getByTestId('watch-input'), WATCHED);
    await fireEvent.press(screen.getByTestId('watch-submit'));

    await waitFor(() => expect(navigation.popToTop).toHaveBeenCalled());
    const current = env.container.accountService.getCurrentAccount();

    expect(isWatchAccount(current) && current.address).toBe(WATCHED);
    expect(toastMessage()).toBe('View-only 1 added');
  });

  it('keeps the current account while a dApp request is open, then selects the new wallet and returns home', async () => {
    const { env, navigation } = await setup();
    const before = env.container.accountService.getCurrentAccount()?.id;

    // A signing request opened over the screen while the wallet was being added.
    navigation.isFocused.mockReturnValue(false);
    navigation.getState.mockReturnValue({ routes: [{ key: 'test-route', name: 'AddWatchAccount' }, { key: 'dapp', name: 'DappRequest' }] });
    await fireEvent.changeText(screen.getByTestId('watch-input'), WATCHED);
    await fireEvent.press(screen.getByTestId('watch-submit'));

    await waitFor(() => expect(toastMessage()).toBe('View-only 1 added'));
    expect(env.container.accountService.getAccounts().some(item => isWatchAccount(item) && item.address === WATCHED)).toBe(true);
    expect(env.container.accountService.getCurrentAccount()?.id).toBe(before);
    expect(navigation.popToTop).not.toHaveBeenCalled();

    navigation.isFocused.mockReturnValue(true);
    await act(async () => navigation.emit('focus'));

    const current = env.container.accountService.getCurrentAccount();

    expect(isWatchAccount(current) && current.address).toBe(WATCHED);
    expect(navigation.popToTop).toHaveBeenCalledTimes(1);
  });

  it('resolves a username and names the wallet after it', async () => {
    const { env } = await setup();

    await fireEvent.changeText(screen.getByTestId('watch-input'), 'moul');
    await fireEvent.press(screen.getByTestId('watch-submit'));

    await waitFor(() => expect(env.container.accountService.getCurrentAccount()?.name).toBe('moul'));
  });

  it('shows inline errors and clears them on edit', async () => {
    const { env, address } = await setup();

    await fireEvent.changeText(screen.getByTestId('watch-input'), 'nobody');
    await fireEvent.press(screen.getByTestId('watch-submit'));
    await waitFor(() => expect(screen.getByTestId('watch-error')).toHaveTextContent('No user named nobody on Mainnet'));

    await fireEvent.changeText(screen.getByTestId('watch-input'), `${WATCHED.slice(0, -1)}6`);
    expect(screen.queryByTestId('watch-error')).toBeNull();
    await fireEvent.press(screen.getByTestId('watch-submit'));
    await waitFor(() => expect(screen.getByTestId('watch-error')).toHaveTextContent('Enter a valid address'));

    await fireEvent.changeText(screen.getByTestId('watch-input'), address);
    await fireEvent.press(screen.getByTestId('watch-submit'));
    await waitFor(() => expect(screen.getByTestId('watch-error')).toHaveTextContent('This wallet is already added'));
    expect(env.container.accountService.getAccounts()).toHaveLength(1);
  });

  it('shows a registered username as valid, like an address, once it resolves', async () => {
    await setup();

    await fireEvent.changeText(screen.getByTestId('watch-input'), 'nobody');
    await act(() => new Promise(resolve => setTimeout(resolve, 600)));
    expect(screen.getByTestId('watch-paste')).toBeTruthy();

    await fireEvent.changeText(screen.getByTestId('watch-input'), 'moul');
    await waitFor(() => expect(screen.queryByTestId('watch-paste')).toBeNull());

    // Editing drops the valid state right away, before the next lookup.
    await fireEvent.changeText(screen.getByTestId('watch-input'), 'mou');
    expect(screen.getByTestId('watch-paste')).toBeTruthy();
  });

  it('applies only the latest input’s lookup when answers arrive out of order', async () => {
    const { env } = await setup();
    const pending: Record<string, (value: string) => void> = {};
    const evaluate = jest.fn((_pkgPath: string, expression: string) => new Promise<string>((resolve) => {
      pending[expression] = resolve;
    }));

    env.gno.state.evaluate = evaluate as unknown as typeof env.gno.state.evaluate;
    await fireEvent.changeText(screen.getByTestId('watch-input'), 'moul');
    await waitFor(() => expect(pending[buildResolveUsernameExpression('moul')]).toBeDefined());
    await fireEvent.changeText(screen.getByTestId('watch-input'), 'nobody');
    await waitFor(() => expect(pending[buildResolveUsernameExpression('nobody')]).toBeDefined());

    // The newer lookup fails first; the older one then resolves but belongs to text that is gone.
    await act(async () => pending[buildResolveUsernameExpression('nobody')]('("" string)'));
    await act(async () => pending[buildResolveUsernameExpression('moul')](`("${WATCHED}" string)`));
    expect(screen.getByTestId('watch-input').props.value).toBe('nobody');
    expect(screen.getByTestId('watch-paste')).toBeTruthy();
  });

  it('pastes from the clipboard', async () => {
    jest.mocked(Clipboard.getString).mockResolvedValueOnce(` ${WATCHED} `);
    await setup();

    await fireEvent.press(screen.getByTestId('watch-paste'));
    await waitFor(() => expect(screen.getByTestId('watch-input').props.value).toBe(WATCHED));
  });
});
