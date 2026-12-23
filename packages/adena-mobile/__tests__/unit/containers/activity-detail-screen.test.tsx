import Clipboard from '@react-native-clipboard/clipboard';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';

import { ActivityDetailScreen } from '../../../src/containers/main/activity-detail-screen';
import { Activity } from '../../../src/domain/activity';
import { queryKeys } from '../../../src/queries/query-keys';
import { mapApiHistoryItem } from '../../../src/repositories/chain/gno/history/gno-api-history.mapper';
import { DEFAULT_NETWORK_ID } from '../../../src/resources';
import { useSessionStore } from '../../../src/stores/session.store';
import { transactionExplorerUrl } from '../../../src/utils/explorer';
import { anchorPopovers } from '../../helpers/popover';
import { createQueryClient, renderScreen, resetStores, setupWallet, toastMessage } from '../../helpers/render-screen';

jest.setTimeout(20_000);

const HASH = 'ab'.repeat(32);
const full: Activity = {
  hash: HASH,
  height: 42,
  type: 'TRANSFER',
  typeName: 'Transfer',
  title: 'Received',
  status: 'SUCCESS',
  direction: 'in',
  amount: { value: '1500000', denom: 'ugnot' },
  networkFee: { value: '1000', denom: 'ugnot' },
  extraInfo: '+2',
  from: 'g1from',
  to: 'g1to',
  timestamp: '2026-11-20T10:00:00Z',
};

const switchNetwork = (env: Awaited<ReturnType<typeof setupWallet>>['env'], networkId: string): Promise<void> => act(async () => {
  env.container.networkService.selectNetwork(networkId);
  useSessionStore.getState().bumpRevision();
});

const settle = (): Promise<void> => act(async () => {
  await new Promise(resolve => setTimeout(resolve, 0));
});

describe('ActivityDetailScreen', () => {
  beforeEach(() => {
    resetStores();
    jest.restoreAllMocks();
    anchorPopovers();
  });

  it('shows every row, copies the hash and opens Gnoscan', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const { env } = await setupWallet();

    jest.spyOn(env.container.tokenService, 'getTokenList').mockResolvedValue([]);
    const { navigation } = await renderScreen(ActivityDetailScreen, { env, params: { activity: full, networkId: DEFAULT_NETWORK_ID } });

    expect(screen.getByText('Received +2')).toBeTruthy();
    expect(screen.getByRole('header', { name: '1500000 ugnot (raw)' })).toBeTruthy();
    expect(screen.getByText('From')).toBeTruthy();
    expect(screen.getByText('g1from')).toBeTruthy();
    expect(screen.getByText('Network fee')).toBeTruthy();
    expect(screen.queryByText('42')).toBeNull();

    await fireEvent.press(screen.getByText('Show more'));
    expect(screen.getByText('Transfer')).toBeTruthy();
    expect(screen.getByText('g1to')).toBeTruthy();
    expect(screen.getByText('42')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('activity-menu'));
    await fireEvent.press(screen.getByText('Copy transaction ID'));
    expect(Clipboard.setString).toHaveBeenCalledWith(HASH);
    expect(toastMessage()).toBe('Transaction hash copied');

    await fireEvent.press(screen.getByRole('button', { name: 'View on Gnoscan' }));
    expect(openURL).toHaveBeenCalledWith(expect.stringContaining(`txhash=${HASH}`));

    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('omits optional rows for a failed outgoing call', async () => {
    const { env } = await setupWallet();
    const minimal: Activity = { hash: HASH, type: 'CONTRACT_CALL', title: 'Swap', status: 'FAIL', direction: 'out', amount: { value: '5', denom: 'ugnot' } };

    await renderScreen(ActivityDetailScreen, { env, params: { activity: minimal, networkId: DEFAULT_NETWORK_ID } });

    expect(screen.getByText('Swap')).toBeTruthy();
    expect(screen.getByText('Failed')).toBeTruthy();
    await fireEvent.press(screen.getByText('Show more'));
    expect(screen.getByText('-')).toBeTruthy();
    expect(screen.queryByText('From')).toBeNull();
    expect(screen.queryByText('To')).toBeNull();
    expect(screen.queryByText('Network fee')).toBeNull();
    expect(screen.queryByText('Block')).toBeNull();
    await settle();
  });

  it('colors a plain outgoing transfer and hides the explorer without one', async () => {
    const { env } = await setupWallet();

    env.container.networkService.selectNetwork('atomone-testnet-1');
    await renderScreen(ActivityDetailScreen, { env, params: { activity: { ...full, direction: 'out', extraInfo: undefined }, networkId: 'atomone-testnet-1' } });

    expect(screen.getByText('Received')).toBeTruthy();
    expect(screen.getByText('To')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'View on Gnoscan' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy transaction hash' })).toBeTruthy();
    await settle();
  });

  it.each([
    ['another Gno network', DEFAULT_NETWORK_ID, 'onyx-1'],
    ['a Cosmos network', DEFAULT_NETWORK_ID, 'atomone-testnet-1'],
    ['the default network from a testnet', 'onyx-1', DEFAULT_NETWORK_ID],
  ])('stays on the opening network after switching to %s', async (_name, openedId, nextId) => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const { env } = await setupWallet();
    const opened = env.container.networkService.getNetwork(openedId);
    const next = env.container.networkService.getNetwork(nextId);
    const getTokenList = jest.spyOn(env.container.tokenService, 'getTokenList').mockResolvedValue([]);

    env.container.networkService.selectNetwork(openedId);
    await renderScreen(ActivityDetailScreen, { env, params: { activity: full, networkId: openedId } });
    await switchNetwork(env, nextId);
    await fireEvent.press(screen.getByText('Show more'));

    expect(screen.getByText(opened.networkName)).toBeTruthy();
    expect(screen.queryByText(next.networkName)).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'View on Gnoscan' }));
    expect(openURL).toHaveBeenLastCalledWith(transactionExplorerUrl(opened, HASH));
    expect(getTokenList.mock.calls.map(call => call[1].id)).not.toContain(nextId);
    await settle();
  });

  it('reads swap amounts from the opening network', async () => {
    const { env } = await setupWallet();
    const getSwap = jest.spyOn(env.container.activityService, 'getSwap').mockResolvedValue(null);
    const swap: Activity = { ...full, type: 'SWAP', direction: 'none', extraInfo: undefined };

    jest.spyOn(env.container.tokenService, 'getTokenList').mockResolvedValue([]);
    // Opened after the switch, as when the screen is restored above a changed network.
    env.container.networkService.selectNetwork('onyx-1');
    await renderScreen(ActivityDetailScreen, { env, params: { activity: swap, networkId: DEFAULT_NETWORK_ID } });
    await settle();

    expect(getSwap).toHaveBeenCalled();
    expect(getSwap.mock.calls.map(call => call[1].id)).toEqual(getSwap.mock.calls.map(() => DEFAULT_NETWORK_ID));
  });

  it('keeps the name but drops the explorer link once the opening network is removed', async () => {
    const { env } = await setupWallet();
    const removable = { ...env.container.networkService.getNetwork(DEFAULT_NETWORK_ID), id: 'removed', networkName: 'Old chain' };
    const getNetworks = env.container.networkService.getNetworks.bind(env.container.networkService);
    let present = true;

    jest.spyOn(env.container.networkService, 'getNetworks').mockImplementation(() => (present ? [...getNetworks(), removable] : getNetworks()));
    jest.spyOn(env.container.tokenService, 'getTokenList').mockResolvedValue([]);
    await renderScreen(ActivityDetailScreen, { env, params: { activity: full, networkId: 'removed' } });
    expect(screen.getByRole('button', { name: 'View on Gnoscan' })).toBeTruthy();

    present = false;
    await act(async () => {
      useSessionStore.getState().bumpRevision();
    });

    expect(screen.queryByRole('button', { name: 'View on Gnoscan' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy transaction hash' })).toBeTruthy();
    await fireEvent.press(screen.getByText('Show more'));
    expect(screen.getByText('Old chain')).toBeTruthy();
    await settle();
  });

  it('shows no network or explorer link for a network that is already gone', async () => {
    const { env } = await setupWallet();
    const current = env.container.networkService.getCurrentNetwork();

    jest.spyOn(env.container.tokenService, 'getTokenList').mockResolvedValue([]);
    const getSwap = jest.spyOn(env.container.activityService, 'getSwap');
    const swap: Activity = { ...full, type: 'SWAP', direction: 'none' };

    await renderScreen(ActivityDetailScreen, { env, params: { activity: swap, networkId: 'missing' } });

    expect(screen.queryByRole('button', { name: 'View on Gnoscan' })).toBeNull();
    await fireEvent.press(screen.getByText('Show more'));
    expect(screen.queryByText('Network')).toBeNull();
    expect(screen.queryByText(current.networkName)).toBeNull();
    await settle();
    expect(getSwap).not.toHaveBeenCalled();
  });

  it('never shows a swap amount cached for the active network when the source network is gone', async () => {
    const { env } = await setupWallet();
    const currentNetwork = env.container.networkService.getCurrentNetwork();

    jest.spyOn(env.container.tokenService, 'getTokenList').mockResolvedValue([]);
    const getSwap = jest.spyOn(env.container.activityService, 'getSwap');
    const swap: Activity = { ...full, type: 'SWAP', direction: 'none' };
    const client = createQueryClient();

    // The active network already cached a swap for this same hash (e.g. from the Activity list).
    client.setQueryData(queryKeys.activitySwap(currentNetwork.id, swap.hash), {
      sent: { value: '1000000', denom: 'ugnot' },
      received: { value: '4550753', denom: 'gno.land/r/gnoswap/gns.GNS' },
    });

    await renderScreen(ActivityDetailScreen, { env, client, params: { activity: swap, networkId: 'missing' } });
    await settle();

    expect(getSwap).not.toHaveBeenCalled();
    expect(screen.queryByText('1000000 ugnot (raw)')).toBeNull();
    expect(screen.queryByText('4550753 gns.GNS (raw)')).toBeNull();
    expect(screen.queryByText('Sent')).toBeNull();
    expect(screen.queryByText('Received')).toBeNull();
  });

  it('leads a received NFT with its sender', async () => {
    const { env } = await setupWallet();
    const nft = { denom: 'gno.land/r/demo/nft', value: '7' };
    const received = mapApiHistoryItem({
      txHash: HASH,
      blockHeight: 42,
      successYn: true,
      timestamp: '2026-11-20T10:00:00Z',
      fromAddress: 'g1from',
      toAddress: 'g1to',
      messageCount: 1,
      func: [{ funcType: 'TransferFrom', messageType: '/vm.m_call', pkgPath: nft.denom }],
      fee: { denom: 'ugnot', value: '1000' },
      amountIn: nft,
      amountOut: { denom: '', value: '' },
      isGRC20Transfer: false,
      isGRC721Transfer: true,
    }, 'g1to');

    jest.spyOn(env.container.tokenService, 'getTokenList').mockResolvedValue([]);
    await renderScreen(ActivityDetailScreen, { env, params: { activity: received, networkId: DEFAULT_NETWORK_ID } });

    expect(screen.getByRole('header', { name: 'nft #7' })).toBeTruthy();
    expect(screen.getByText('From')).toBeTruthy();
    expect(screen.getByText('g1from')).toBeTruthy();
    expect(screen.queryByText('g1to')).toBeNull();
    await settle();
  });
});
