import { act, fireEvent, screen } from '@testing-library/react-native';
import { Linking, Share } from 'react-native';

import { AccountProfileScreen } from '../../../../src/containers/main/account-profile-screen';
import { ActivityFilterKind } from '../../../../src/domain/activity';
import { NftCollection } from '../../../../src/domain/nft';
import { getNativeTokenFor } from '../../../../src/resources';
import { renderScreen, resetStores, setupWallet } from '../../../helpers/render-screen';

jest.setTimeout(20_000);

const ADDRESS = 'g1qyfled5ulf6wmu2u4smstn8rlzazanmqt0n8kh';
const COLLECTION: NftCollection = {
  id: 'gno.land/r/gnoswap/gnft.GNFT.0000000',
  packagePath: 'gno.land/r/gnoswap/gnft',
  name: 'GNOSWAP NFT',
  symbol: 'GNFT',
  ownedCount: 302,
  supportsTokenUri: false,
  supportsMetadata: false,
};

describe('AccountProfileScreen', () => {
  beforeEach(() => {
    resetStores();
    jest.restoreAllMocks();
  });

  it('shows the address holdings, collections and activity', async () => {
    const { env, network } = await setupWallet();
    const native = getNativeTokenFor(network);
    const getHoldingsOf = jest.spyOn(env.container.tokenService, 'getHoldingsOf').mockResolvedValue({ tokens: [native], balances: { [native.id]: '12500000' } });
    const getCollectionsOf = jest.spyOn(env.container.nftService, 'getCollectionsOf').mockResolvedValue([COLLECTION]);
    const getActivitiesOf = jest.spyOn(env.container.activityService, 'getActivitiesOf').mockResolvedValue({ items: [], cursor: null, hasNext: false });
    const { navigation } = await renderScreen(AccountProfileScreen, { env, params: { address: ADDRESS } });

    expect(screen.getByText('Acc')).toBeTruthy();
    expect(screen.getByText('g1qyfl...t0n8kh')).toBeTruthy();
    expect(await screen.findByText('12.5 GNOT')).toBeTruthy();
    expect(getHoldingsOf).toHaveBeenCalledWith(ADDRESS, network);
    expect(getCollectionsOf).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole('tab', { name: 'NFTs' }));
    await fireEvent.press(await screen.findByText('GNOSWAP NFT'));
    expect(navigation.navigate).toHaveBeenLastCalledWith('NftCollection', { collection: COLLECTION, ownerAddress: ADDRESS });

    await fireEvent.press(screen.getByRole('tab', { name: 'Activity' }));
    expect(await screen.findByText('No activity yet')).toBeTruthy();
    expect(getActivitiesOf).toHaveBeenCalledWith(ADDRESS, network, { kind: ActivityFilterKind.ALL }, null);

    await fireEvent.press(screen.getByRole('button', { name: 'Send' }));
    expect(navigation.navigate).toHaveBeenLastCalledWith('SendAmount', { toAddress: ADDRESS });
  });

  it('offers explorer, copy and share from the menu', async () => {
    const { env } = await setupWallet();

    jest.spyOn(env.container.tokenService, 'getHoldingsOf').mockResolvedValue({ tokens: [], balances: {} });
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction, activityType: undefined });

    await renderScreen(AccountProfileScreen, { env, params: { address: ADDRESS } });
    await fireEvent.press(screen.getByRole('button', { name: 'More options' }));
    await fireEvent.press(await screen.findByText('View on Gnoscan'));
    expect(openURL).toHaveBeenCalledWith(expect.stringContaining(`/account/${ADDRESS}`));

    await fireEvent.press(screen.getByRole('button', { name: 'More options' }));
    await fireEvent.press(await screen.findByText('Share'));
    expect(share).toHaveBeenCalledWith({ message: ADDRESS });
    await act(async () => undefined);
  });
  it('keeps a custom network rpc key out of the explorer link', async () => {
    const { env } = await setupWallet();
    const custom = await env.container.networkService.addCustomNetwork({ networkName: 'Keyed node', rpcUrl: 'https://my.node/0123456789abcdef0123456789abcdef', chainId: 'gnoland-1' });

    env.container.networkService.selectNetwork(custom.id);
    jest.spyOn(env.container.tokenService, 'getHoldingsOf').mockResolvedValue({ tokens: [], balances: {} });
    const openURL = jest.spyOn(Linking, 'openURL').mockClear().mockResolvedValue(undefined);

    await renderScreen(AccountProfileScreen, { env, params: { address: ADDRESS } });
    await fireEvent.press(screen.getByRole('button', { name: 'More options' }));

    expect(await screen.findByText('Share')).toBeTruthy();
    expect(screen.queryByText('View on Gnoscan')).toBeNull();
    expect(openURL).not.toHaveBeenCalled();
    await act(async () => undefined);
  });

  it('still links a custom network whose rpc url is shareable', async () => {
    const { env } = await setupWallet();
    const custom = await env.container.networkService.addCustomNetwork({ networkName: 'Public node', rpcUrl: 'https://my.node', chainId: 'gnoland-1' });

    env.container.networkService.selectNetwork(custom.id);
    jest.spyOn(env.container.tokenService, 'getHoldingsOf').mockResolvedValue({ tokens: [], balances: {} });
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);

    await renderScreen(AccountProfileScreen, { env, params: { address: ADDRESS } });
    await fireEvent.press(screen.getByRole('button', { name: 'More options' }));
    await fireEvent.press(await screen.findByText('View on Gnoscan'));

    expect(openURL).toHaveBeenCalledWith(`https://gnoscan.io/account/${ADDRESS}?type=custom&rpcUrl=${encodeURIComponent('https://my.node')}`);
    await act(async () => undefined);
  });
});
