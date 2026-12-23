import { fromBase64 } from '@cosmjs/encoding';
import { Tx } from '@gnolang/tm2-js-client';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

import { SendAmountScreen } from '../../../src/containers/main/send-amount-screen';
import { KeyringType } from '../../../src/crypto/keyring';
import { COSMOS_FEE_POLICY } from '../../../src/domain/fee';
import { BiometricOutcome } from '../../../src/security/memory-secure-store';
import { renderScreen, resetStores, setupWallet, TestEnv, toastMessage } from '../../helpers/render-screen';
import { API_URL, createTestContainer, RESOURCE_BASE } from '../../helpers/test-container';

const RECIPIENT = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const PERUN = 'gno.land/r/demo/defi/grc20factory.PERUN';

const setup = async (balance = '2500000ugnot') => {
  const wallet = await setupWallet(createTestContainer());
  const { env, address } = wallet;

  env.http
    .on(`${RESOURCE_BASE}/gno-native/gnoland-1.json`, [{ denom: 'ugnot', name: 'Gno.land', symbol: 'GNOT', decimals: 6, image: '/gno-native/images/ugnot.svg' }])
    .on(`${RESOURCE_BASE}/grc20/gnoland-1.json`, [])
    .on(`${API_URL}/v1/accounts/${address}`, {
      data: {
        address,
        assets: [{ tokenType: 'GRC20', tokenId: `${PERUN}.0000001`, tokenKey: PERUN, packagePath: 'gno.land/r/demo/defi/grc20factory', name: 'Perun', symbol: 'PERUN', decimals: 6, amount: '5', logoUrl: null, address }],
      },
    })
    .on(`${API_URL}/v1/prices`, { data: { items: [] } });
  env.gno.state.balances[address] = balance;
  env.gno.state.evaluate = (_pkg, expression): string => (expression.includes('BalanceOf')
    ? (expression.match(/Get\("/g) ?? []).map(() => '(true bool)\n(7000000 int64)').join('\n')
    : '("Perun" string)\n("PERUN" string)\n(6 int)');

  return wallet;
};

const render = (env: TestEnv, params: object = {}) => renderScreen(SendAmountScreen, { env, params: { toAddress: RECIPIENT, ...params } });

const press = async (...keys: string[]): Promise<void> => {
  for (const key of keys) {
    await fireEvent.press(screen.getByRole('keyboardkey', { name: key }));
  }
};

const waitForBalance = (label: string): Promise<unknown> => waitFor(() => expect(screen.getByText(label)).toBeTruthy());

describe('SendAmountScreen', () => {
  beforeEach(resetStores);

  it('types an amount with the keypad and flags amounts above the balance', async () => {
    const { env } = await setup();
    const { navigation } = await render(env);

    await waitForBalance('2.5 GNOT');
    expect(screen.getByText('Recipient')).toBeTruthy();
    await press('1', 'Decimal point', '5', '7', 'Delete');
    expect(screen.getByText('1.5')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Review transfer' })).toBeEnabled();

    await press('Delete', 'Delete', 'Delete', '9', '9', '9');
    expect(screen.getByText('Insufficient balance')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Review transfer' })).toBeDisabled();

    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('fills MAX for the native coin leaving room for the fee', async () => {
    const { env } = await setup();

    await render(env);
    await waitForBalance('2.5 GNOT');
    await fireEvent.press(screen.getByRole('button', { name: 'Max' }));
    expect(await screen.findByText('2.499867')).toBeTruthy();
  });

  it('leaves the amount empty when the fee exceeds the balance on MAX', async () => {
    const { env } = await setup('100ugnot');

    await render(env);
    await waitForBalance('0.0001 GNOT');
    await press('1');
    await fireEvent.press(screen.getByRole('button', { name: 'Max' }));
    await waitFor(() => expect(screen.getAllByText('0')).toHaveLength(2));
    expect(screen.getByRole('button', { name: 'Review transfer' })).toBeDisabled();
  });

  it('shows MAX failures', async () => {
    const { env } = await setup();

    jest.spyOn(env.container.transactionService, 'maxTransferAmount').mockRejectedValueOnce(new Error('simulation failed'));
    await render(env);
    await waitForBalance('2.5 GNOT');
    await fireEvent.press(screen.getByRole('button', { name: 'Max' }));
    expect(await screen.findByText('simulation failed')).toBeTruthy();
  });

  it('reviews with the default fee and broadcasts the transfer', async () => {
    const { env } = await setup();

    env.container.addressBookService.add({ name: 'Alice', address: RECIPIENT }, env.container.networkService.getCurrentNetwork());
    const { navigation } = await render(env);

    expect(screen.getByText('Alice')).toBeTruthy();
    await waitForBalance('2.5 GNOT');
    await fireEvent.press(screen.getByRole('button', { name: 'Memo, Optional' }));
    await fireEvent.changeText(screen.getByLabelText('Memo (optional)'), 'thanks');
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('button', { name: 'Memo, thanks' })).toBeTruthy();

    await waitFor(() => expect(screen.getByText('0.000111 GNOT')).toBeTruthy());
    await press('1');
    await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
    expect(await screen.findByRole('button', { name: 'Send 1 GNOT' })).toBeTruthy();
    expect(screen.getByText('Review send')).toBeTruthy();
    expect(screen.getByText('thanks')).toBeTruthy();
    expect(screen.queryByText('Total')).toBeNull();

    // The fee row is static: the default tier is shown and no tier sheet opens from it.
    expect(screen.getByLabelText('Network fee, 0.000111 GNOT')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Network fee, 0.000111 GNOT' })).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: /^Send [0-9]/ }));
    await waitFor(() => expect(navigation.popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet', params: { tab: 'activity' } }));
    expect(env.gno.state.broadcasts).toHaveLength(1);
    // The static row's fee is the one signed.
    expect(Tx.decode(fromBase64(env.gno.state.broadcasts[0])).fee?.gas_fee).toBe('111ugnot');
    expect(toastMessage()).toBe('Sent 1 GNOT to Alice');
    expect(env.container.recentRecipientService.getFor(env.container.networkService.getCurrentNetwork())).toEqual([RECIPIENT]);
  });

  it('uses the Slow fee when only Slow is affordable and the policy keeps the gas margin on Slow', async () => {
    const { env } = await setup();

    // A price-scaled policy (Cosmos): 1,300,000 gas at 1 (Slow) fits the 1.5 GNOT left after sending 1 GNOT; Average (1.2) does not.
    jest.spyOn(env.container.transactionService, 'estimateFee').mockResolvedValue({ gasUsed: '1000000', gasPrice: '1', denom: 'ugnot', policy: COSMOS_FEE_POLICY });
    await render(env);
    await waitForBalance('2.5 GNOT');
    await press('1');
    await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
    expect(await screen.findByLabelText('Network fee, 1.3 GNOT')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: /^Send [0-9]/ }));
    await waitFor(() => expect(env.gno.state.broadcasts).toHaveLength(1));
    expect(Tx.decode(fromBase64(env.gno.state.broadcasts[0])).fee?.gas_fee).toBe('1300000ugnot');
  });

  it('sends only after the transaction biometric check passes', async () => {
    const { env } = await setup();

    await env.container.walletService.enableTransactionBiometrics({ title: 'Turn on' });
    env.secureStore.biometricOutcome = BiometricOutcome.CANCEL;
    const { navigation } = await render(env);

    await waitForBalance('2.5 GNOT');
    await press('1');
    await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
    await fireEvent.press(await screen.findByRole('button', { name: /^Send [0-9]/ }));
    // A cancel sends nothing and keeps the review open.
    await waitFor(() => expect(screen.getByRole('button', { name: /^Send [0-9]/ })).toBeEnabled());
    expect(env.gno.state.broadcasts).toHaveLength(0);
    expect(navigation.popTo).not.toHaveBeenCalled();
    expect(env.container.recentRecipientService.getFor(env.container.networkService.getCurrentNetwork())).toEqual([]);

    env.secureStore.biometricOutcome = BiometricOutcome.SUCCESS;
    await fireEvent.press(screen.getByRole('button', { name: /^Send [0-9]/ }));
    await waitFor(() => expect(env.gno.state.broadcasts).toHaveLength(1));
    expect(env.container.recentRecipientService.getFor(env.container.networkService.getCurrentNetwork())).toEqual([RECIPIENT]);
  });

  it('does not send when the review closed while the biometric prompt was up', async () => {
    const { env } = await setup();
    let pass: () => void = () => undefined;

    await env.container.walletService.enableTransactionBiometrics({ title: 'Turn on' });
    const confirm = jest.spyOn(env.container.walletService, 'confirmTransactionBiometrics').mockImplementationOnce(() => new Promise<void>((resolve) => {
      pass = resolve;
    }));
    const { navigation } = await render(env);

    await waitForBalance('2.5 GNOT');
    await press('1');
    await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
    await fireEvent.press(await screen.findByRole('button', { name: /^Send [0-9]/ }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    await screen.findByRole('button', { name: 'Review transfer' });
    // Reviewed again before the first prompt settles: that prompt must not send this one either.
    await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
    await screen.findByRole('button', { name: /^Send [0-9]/ });
    await act(async () => pass());
    expect(env.gno.state.broadcasts).toHaveLength(0);
    expect(navigation.popTo).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole('button', { name: /^Send [0-9]/ }));
    await waitFor(() => expect(env.gno.state.broadcasts).toHaveLength(1));
  });

  it('reports a failed broadcast and closes the review', async () => {
    const { env } = await setup();

    jest.spyOn(env.container.transactionService, 'signAndBroadcast').mockRejectedValueOnce(new Error('node rejected the tx'));
    const { navigation } = await render(env);

    await waitForBalance('2.5 GNOT');
    await press('1');
    await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
    await fireEvent.press(await screen.findByRole('button', { name: /^Send [0-9]/ }));
    expect(await screen.findByText('node rejected the tx')).toBeTruthy();
    expect(navigation.popTo).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(screen.queryByText('node rejected the tx')).toBeNull());
    expect(screen.getByRole('button', { name: 'Review transfer' })).toBeTruthy();
  });

  it('shows preparation errors such as an invalid recipient', async () => {
    const { env } = await setup();

    await render(env, { toAddress: 'g1invalid' });
    await waitForBalance('2.5 GNOT');
    await press('1');
    await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
    expect(await screen.findByText('Enter a valid address')).toBeTruthy();
    await press('2');
    expect(screen.queryByText('Enter a valid address')).toBeNull();
  });

  it('switches token through the picker and omits the total for non-fee tokens', async () => {
    const { env } = await setup();

    await render(env);
    await waitForBalance('2.5 GNOT');
    await press('1');
    await fireEvent.press(screen.getByRole('button', { name: 'Select token, GNOT' }));
    await fireEvent.press(await screen.findByText('Perun'));

    await waitForBalance('7 PERUN');
    expect(screen.getAllByText('0')).toHaveLength(2);
    await press('2');
    await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
    expect(await screen.findByRole('button', { name: 'Send 2 PERUN' })).toBeTruthy();
    expect(screen.queryByText('Total')).toBeNull();
  });

  it('starts from the requested token and labels own accounts as recipients', async () => {
    const { env, account, network } = await setup();
    const second = await env.container.accountService.createAccount(account.keyringId, KeyringType.HD_WALLET);

    env.container.accountService.selectAccount(account.id);
    const own = env.container.accountService.getAddress(second, network);

    await render(env, { toAddress: own, tokenId: PERUN });
    expect(screen.getByText(second.name)).toBeTruthy();
    await waitForBalance('7 PERUN');
  });

  it('reports an unknown token id instead of falling back to the native token', async () => {
    const { env } = await setup();

    await render(env, { tokenId: 'gno.land/r/unknown.X' });
    expect(await screen.findByText(/This token isn’t in your token list/)).toBeTruthy();
  });

  describe('a token hidden in Manage tokens', () => {
    const hide = async (wallet: Awaited<ReturnType<typeof setup>>, tokenId: string): Promise<void> => {
      const { env, account, network } = wallet;

      await env.container.tokenService.getTokenList(account, network);
      env.container.tokenService.setVisibility(account, network, tokenId, false);
    };

    it('sends the hidden GRC20 token a send was started for, without un-hiding it', async () => {
      const wallet = await setup();
      const { env, account, network } = wallet;

      await hide(wallet, PERUN);
      const prepare = jest.spyOn(env.container.transactionService, 'prepareTransfer');
      const { navigation } = await render(env, { tokenId: PERUN });

      await waitForBalance('7 PERUN');
      expect(screen.queryByText(/This token isn’t in your token list/)).toBeNull();
      await press('2');
      await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
      await fireEvent.press(await screen.findByRole('button', { name: 'Send 2 PERUN' }));

      await waitFor(() => expect(navigation.popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet', params: { tab: 'activity' } }));
      // Fee previews and MAX also prepare one-unit drafts; the reviewed one carries the entered amount.
      expect(prepare).toHaveBeenCalledWith(expect.objectContaining({ token: expect.objectContaining({ id: PERUN }), amount: '2000000' }));
      expect(env.gno.state.broadcasts).toHaveLength(1);
      expect(toastMessage()).toBe('Sent 2 PERUN to g1jg8m...fvsqf5');
      expect(env.container.tokenService.getStoredToken(account, network, PERUN)?.visible).toBe(false);
    });

    it('fills MAX with the hidden token balance and flags amounts above it', async () => {
      const wallet = await setup();

      await hide(wallet, PERUN);
      await render(wallet.env, { tokenId: PERUN });
      await waitForBalance('7 PERUN');
      await fireEvent.press(screen.getByRole('button', { name: 'Max' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Review transfer' })).toBeEnabled());
      await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
      expect(await screen.findByRole('button', { name: 'Send 7 PERUN' })).toBeTruthy();
      await fireEvent.press(screen.getByRole('button', { name: 'Back' }));

      await press('1');
      expect(screen.getByText('Insufficient balance')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Review transfer' })).toBeDisabled();
    });

    it('keeps the hidden token out of the token picker', async () => {
      const wallet = await setup();

      await hide(wallet, PERUN);
      await render(wallet.env, { tokenId: PERUN });
      await waitForBalance('7 PERUN');
      await fireEvent.press(screen.getByRole('button', { name: 'Select token, PERUN' }));
      expect(await screen.findByText('Gno.land')).toBeTruthy();
      expect(screen.queryByText('Perun')).toBeNull();

      await fireEvent.press(screen.getByText('Gno.land'));
      await waitForBalance('2.5 GNOT');
    });

    it('still sends GNOT requested by id, which cannot be hidden', async () => {
      const wallet = await setup();

      await hide(wallet, 'ugnot');
      await render(wallet.env, { tokenId: 'ugnot' });
      await waitForBalance('2.5 GNOT');
      await fireEvent.press(screen.getByRole('button', { name: 'Max' }));
      expect(await screen.findByText('2.499867')).toBeTruthy();
      await fireEvent.press(screen.getByRole('button', { name: 'Review transfer' }));
      expect(await screen.findByRole('button', { name: 'Send 2.499867 GNOT' })).toBeTruthy();
    });
  });

  it('cannot review without an account', async () => {
    await render(createTestContainer());
    expect(screen.getByText('… GNOT')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Max' })).toBeDisabled();
  });
});
