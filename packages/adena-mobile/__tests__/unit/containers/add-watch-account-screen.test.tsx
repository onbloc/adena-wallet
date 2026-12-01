import Clipboard from '@react-native-clipboard/clipboard';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';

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

  it('pastes from the clipboard', async () => {
    jest.mocked(Clipboard.getString).mockResolvedValueOnce(` ${WATCHED} `);
    await setup();

    await fireEvent.press(screen.getByTestId('watch-paste'));
    await waitFor(() => expect(screen.getByTestId('watch-input').props.value).toBe(WATCHED));
  });
});
