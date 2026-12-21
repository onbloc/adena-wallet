import { fireEvent, screen } from '@testing-library/react-native';

import { SendRecipientScreen } from '../../../src/containers/main/send-recipient-screen';
import { KeyringType } from '../../../src/crypto/keyring';
import { renderScreen, resetStores, setupWallet } from '../../helpers/render-screen';

const RECIPIENT = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

describe('SendRecipientScreen', () => {
  beforeEach(resetStores);

  it('rejects invalid addresses and forwards a typed one with the token', async () => {
    const { env } = await setupWallet();
    const { navigation } = await renderScreen(SendRecipientScreen, { env, params: { tokenId: 'ugnot' } });
    const search = screen.getByLabelText('Search name or address');

    await fireEvent.changeText(search, 'g1nope');
    expect(screen.getByText('Enter a valid Gno.land address.')).toBeTruthy();

    await fireEvent.changeText(search, ` ${RECIPIENT} `);
    expect(screen.queryByText('Enter a valid Gno.land address.')).toBeNull();
    await fireEvent.press(screen.getByTestId('recipient-result'));
    expect(navigation.navigate).toHaveBeenCalledWith('SendAmount', { toAddress: RECIPIENT, tokenId: 'ugnot' });

    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('labels saved and own addresses and picks them from the lists', async () => {
    const { env, account, network } = await setupWallet();
    const second = await env.container.accountService.createAccount(account.keyringId, KeyringType.HD_WALLET);

    env.container.accountService.selectAccount(account.id);
    env.container.addressBookService.add({ name: 'Alice', address: RECIPIENT }, network);
    const own = env.container.accountService.getAddress(second, network);
    const { navigation } = await renderScreen(SendRecipientScreen, { env });

    await fireEvent.press(screen.getByRole('button', { name: /^Alice/ }));
    expect(navigation.navigate).toHaveBeenLastCalledWith('SendAmount', { toAddress: RECIPIENT, tokenId: undefined });
    await fireEvent.press(screen.getByRole('button', { name: new RegExp(`^${second.name}`) }));
    expect(navigation.navigate).toHaveBeenLastCalledWith('SendAmount', { toAddress: own, tokenId: undefined });

    await fireEvent.changeText(screen.getByLabelText('Search name or address'), RECIPIENT);
    expect(screen.getAllByText('Alice')).toHaveLength(2);
    await fireEvent.changeText(screen.getByLabelText('Search name or address'), own);
    expect(screen.getAllByText(second.name)).toHaveLength(2);

    await fireEvent.changeText(screen.getByLabelText('Search name or address'), 'ali');
    expect(screen.getByText('Alice')).toBeTruthy();
    expect(screen.queryByText(second.name)).toBeNull();
    expect(screen.queryByText('Enter a valid Gno.land address.')).toBeNull();
  });

  it('lists recent recipients by name, once each, without own wallets', async () => {
    const { env, account, network } = await setupWallet();
    const second = await env.container.accountService.createAccount(account.keyringId, KeyringType.HD_WALLET);
    const other = 'g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj';

    env.container.accountService.selectAccount(account.id);
    env.container.addressBookService.add({ name: 'Alice', address: RECIPIENT }, network);
    env.container.recentRecipientService.record(network, other);
    env.container.recentRecipientService.record(network, RECIPIENT);
    env.container.recentRecipientService.record(network, env.container.accountService.getAddress(second, network));
    env.container.recentRecipientService.record(network, other.toUpperCase());
    const { navigation } = await renderScreen(SendRecipientScreen, { env });

    // Recent lists the unnamed address (once, despite the repeat in upper case) by its short address and the saved one by name;
    // "Alice" appears a second time in the address book. The own wallet stays under "Your wallets" only.
    expect(screen.getAllByRole('button', { name: /^g1us84/ })).toHaveLength(1);
    expect(screen.getAllByText('Alice')).toHaveLength(2);
    expect(screen.getAllByText(second.name)).toHaveLength(1);

    await fireEvent.press(screen.getAllByRole('button', { name: /^Alice/ })[0]);
    expect(navigation.navigate).toHaveBeenLastCalledWith('SendAmount', { toAddress: RECIPIENT, tokenId: undefined });
  });
});
