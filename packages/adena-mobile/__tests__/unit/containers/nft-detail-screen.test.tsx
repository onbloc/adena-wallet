import { act, fireEvent, screen } from '@testing-library/react-native';

import { NftDetailScreen } from '../../../src/containers/main/nft-detail-screen';
import { KeyringType } from '../../../src/crypto/keyring';
import { Account } from '../../../src/domain/account';
import { Network } from '../../../src/domain/network';
import { NftCollection, NftItem } from '../../../src/domain/nft';
import { SEND_NETWORK_CHANGED_NOTICE, SEND_WALLET_CHANGED_NOTICE } from '../../../src/hooks/use-send-draft-pin';
import { useSessionStore } from '../../../src/stores/session.store';
import { renderScreen, resetStores, setupWallet, toastMessage } from '../../helpers/render-screen';

jest.setTimeout(20_000);

const collection: NftCollection = {
  id: 'gno.land/r/demo/nft.NFT.1',
  packagePath: 'gno.land/r/demo/nft',
  name: 'Demo collection',
  symbol: 'NFT',
  ownedCount: 2,
  supportsTokenUri: true,
  supportsMetadata: true,
};
const item: NftItem = { collectionId: collection.id, packagePath: collection.packagePath, nftId: '7', name: 'Demo', symbol: 'NFT' };
const originOf = (network: Network, account: Account) => ({ networkId: network.id, accountId: account.id });

describe('NftDetailScreen', () => {
  beforeEach(() => {
    resetStores();
    jest.restoreAllMocks();
  });

  it('prefers metadata and sends the NFT', async () => {
    const { env, network, account } = await setupWallet();
    const origin = originOf(network, account);

    jest.spyOn(env.container.nftService, 'getTokenUri').mockResolvedValue(null);
    jest.spyOn(env.container.nftService, 'getMetadata').mockResolvedValue({
      name: 'Golden Gnome',
      description: 'A rare gnome.',
      image: 'https://x.io/7.png',
      attributes: [{ traitType: 'Hat', value: 'Red' }],
    });
    const { navigation } = await renderScreen(NftDetailScreen, { env, params: { collection, item, origin } });

    expect(await screen.findByText('Golden Gnome')).toBeTruthy();
    expect(screen.getByText('A rare gnome.')).toBeTruthy();
    expect(screen.getByText('Traits')).toBeTruthy();
    expect(screen.getByText('Red')).toBeTruthy();
    expect(screen.getByText('Account 1')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Send' }));
    expect(navigation.navigate).toHaveBeenCalledWith('SendNft', { collection, item, origin });
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('shows another owner\'s NFT without a Send action', async () => {
    const { env } = await setupWallet();

    jest.spyOn(env.container.nftService, 'getTokenUri').mockResolvedValue(null);
    jest.spyOn(env.container.nftService, 'getMetadata').mockResolvedValue(null);
    await renderScreen(NftDetailScreen, { env, params: { collection, item, ownerAddress: 'g1qyfled5ulf6wmu2u4smstn8rlzazanmqt0n8kh' } });

    expect(await screen.findByText('g1qyfl...t0n8kh')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    await act(async () => undefined);
  });

  it('opens a Search highlight view-only and returns to the whole collection', async () => {
    const { env } = await setupWallet();

    jest.spyOn(env.container.nftService, 'getTokenUri').mockResolvedValue(null);
    jest.spyOn(env.container.nftService, 'getMetadata').mockResolvedValue(null);
    const { navigation } = await renderScreen(NftDetailScreen, { env, params: { collection, item, viewOnly: true } });

    expect(await screen.findByText('Demo #7')).toBeTruthy();
    expect(screen.queryByText('Owned by')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: `Demo collection, ${collection.packagePath}` }));
    expect(navigation.popTo).toHaveBeenCalledWith('NftCollection', { collection, allItems: true });
    await act(async () => undefined);
  });

  // The item was listed for the network the details opened on; its realm path exists on other Gno networks too.
  it('does not start a send on another network than the one the NFT was opened on', async () => {
    const { env, network, account } = await setupWallet();

    jest.spyOn(env.container.nftService, 'getTokenUri').mockResolvedValue(null);
    jest.spyOn(env.container.nftService, 'getMetadata').mockResolvedValue(null);
    const { navigation } = await renderScreen(NftDetailScreen, { env, params: { collection, item, origin: originOf(network, account) } });

    expect(await screen.findByText('Demo #7')).toBeTruthy();
    expect(network.id).not.toBe('onyx-1');
    env.container.networkService.selectNetwork('onyx-1');
    await act(async () => useSessionStore.getState().bumpRevision());
    // Switching back does not make the stale details sendable again.
    env.container.networkService.selectNetwork(network.id);
    await act(async () => useSessionStore.getState().bumpRevision());
    await fireEvent.press(screen.getByRole('button', { name: 'Send' }));

    expect(navigation.navigate).not.toHaveBeenCalledWith('SendNft', expect.anything());
    expect(navigation.popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet' });
    expect(toastMessage()).toBe(SEND_NETWORK_CHANGED_NOTICE);
  });

  it('does not start a send from another account than the one the NFT was opened for', async () => {
    const { env, account, network } = await setupWallet();

    jest.spyOn(env.container.nftService, 'getTokenUri').mockResolvedValue(null);
    jest.spyOn(env.container.nftService, 'getMetadata').mockResolvedValue(null);
    const { navigation } = await renderScreen(NftDetailScreen, { env, params: { collection, item, origin: originOf(network, account) } });

    expect(await screen.findByText('Demo #7')).toBeTruthy();
    const second = await env.container.accountService.createAccount(account.keyringId, KeyringType.HD_WALLET);

    env.container.accountService.selectAccount(second.id);
    await act(async () => useSessionStore.getState().bumpRevision());
    await fireEvent.press(screen.getByRole('button', { name: 'Send' }));

    expect(navigation.navigate).not.toHaveBeenCalledWith('SendNft', expect.anything());
    expect(navigation.popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet' });
    expect(toastMessage()).toBe(SEND_WALLET_CHANGED_NOTICE);
  });

  // The route carries the selection the item was listed for; details opened under another one do not send it.
  it('does not start a send when the route was listed on another network than the current one', async () => {
    const { env, network, account } = await setupWallet();

    jest.spyOn(env.container.nftService, 'getTokenUri').mockResolvedValue(null);
    jest.spyOn(env.container.nftService, 'getMetadata').mockResolvedValue(null);
    expect(network.id).not.toBe('onyx-1');
    const { navigation } = await renderScreen(NftDetailScreen, { env, params: { collection, item, origin: { networkId: 'onyx-1', accountId: account.id } } });

    expect(await screen.findByText('Demo #7')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Send' }));

    expect(navigation.navigate).not.toHaveBeenCalledWith('SendNft', expect.anything());
    expect(navigation.popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet' });
    expect(toastMessage()).toBe(SEND_NETWORK_CHANGED_NOTICE);
  });

  it('does not start a send when the route was listed for another account than the current one', async () => {
    const { env, network } = await setupWallet();

    jest.spyOn(env.container.nftService, 'getTokenUri').mockResolvedValue(null);
    jest.spyOn(env.container.nftService, 'getMetadata').mockResolvedValue(null);
    const { navigation } = await renderScreen(NftDetailScreen, { env, params: { collection, item, origin: { networkId: network.id, accountId: 'another-account' } } });

    expect(await screen.findByText('Demo #7')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Send' }));

    expect(navigation.navigate).not.toHaveBeenCalledWith('SendNft', expect.anything());
    expect(navigation.popTo).toHaveBeenCalledWith('Main', { screen: 'Wallet' });
    expect(toastMessage()).toBe(SEND_WALLET_CHANGED_NOTICE);
  });

  it('falls back to the item name without metadata or an account', async () => {
    const getMetadata = jest.spyOn((await setupWallet()).env.container.nftService, 'getMetadata');

    await renderScreen(NftDetailScreen, { params: { collection: { ...collection, supportsTokenUri: false, supportsMetadata: false }, item } });

    expect(screen.getByText('Demo #7')).toBeTruthy();
    expect(screen.getByText('-')).toBeTruthy();
    expect(screen.queryByText('Traits')).toBeNull();
    expect(getMetadata).not.toHaveBeenCalled();
    await act(async () => undefined);
  });
});
