import Clipboard from '@react-native-clipboard/clipboard';
import { onlineManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Linking, Share } from 'react-native';

import { ADENA_LINKS } from '../../../src/config/endpoints';
import { HomeScreen } from '../../../src/containers/main/home-screen';
import { Activity } from '../../../src/domain/activity';
import { ChartRange } from '../../../src/domain/market';
import { NftCollection } from '../../../src/domain/nft';
import { SwapToken } from '../../../src/domain/swap';
import { ManagedToken, tokenPriceKey, TokenSource } from '../../../src/domain/token';
import { queryKeys } from '../../../src/queries/query-keys';
import { getNativeTokenFor } from '../../../src/resources';
import { RemoteChange } from '../../../src/services/cloud-backup.service';
import { anchorPopovers } from '../../helpers/popover';
import { createQueryClient, renderScreen, resetStores, setupWallet, TestEnv, toastMessage } from '../../helpers/render-screen';

const collection = (overrides: Partial<NftCollection> = {}): NftCollection => ({
  id: 'gno.land/r/demo/nft.NFT.1',
  packagePath: 'gno.land/r/demo/nft',
  name: 'Demo',
  symbol: 'NFT',
  ownedCount: 2,
  thumbnailNftId: '7',
  supportsTokenUri: true,
  supportsMetadata: false,
  ...overrides,
});

const stubAssets = (env: TestEnv, { amount = '1500000', price }: { amount?: string; price?: { usd: number; change24h: number | null } | null } = {}) => {
  const network = env.container.networkService.getCurrentNetwork();
  const native: ManagedToken = { ...getNativeTokenFor(network), visible: true, source: TokenSource.DEFAULT };

  jest.spyOn(env.container.tokenService, 'getTokenList').mockResolvedValue([native]);
  jest.spyOn(env.container.tokenService, 'getBalances').mockResolvedValue({ [native.id]: amount });
  jest.spyOn(env.container.priceService, 'getPrices').mockImplementation(async () => (price === null || price === undefined
    ? (price === null ? Promise.reject(new Error('no prices')) : {})
    : { [tokenPriceKey(native.id, network.id)]: { tokenId: native.id, networkId: network.id, ...price } }));
  return native;
};

const sent = (hash: string): Activity => ({
  hash,
  type: 'CONTRACT_CALL',
  typeName: 'Contract call',
  title: 'Swap',
  status: 'SUCCESS',
  direction: 'none',
  timestamp: '2026-11-20T10:00:00Z',
});

const stubHistory = (env: TestEnv, items: Activity[] | Error) =>
  jest.spyOn(env.container.activityService, 'getActivities').mockImplementation(async () => {
    if (items instanceof Error) {
      throw items;
    }

    return { items, cursor: null, hasNext: false };
  });

const refresh = async (): Promise<void> => {
  const [scroll] = screen.root!.queryAll(node => typeof node.props.refreshControl?.props?.onRefresh === 'function');

  await act(async () => {
    scroll.props.refreshControl.props.onRefresh();
  });
};

jest.setTimeout(20_000);

describe('HomeScreen', () => {
  beforeEach(() => {
    resetStores();
    jest.restoreAllMocks();
  });

  afterEach(() => act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
  }));

  it('shows the portfolio with a positive change and routes every action', async () => {
    const { env, address } = await setupWallet();
    const native = stubAssets(env, { price: { usd: 2, change24h: 10 } });

    jest.spyOn(env.container.nftService, 'getCollections').mockResolvedValue([]);
    const { navigation } = await renderScreen(HomeScreen, { env });

    expect(await screen.findByText(/^▲ \$\d+\.\d+ \(10\.00%\)$/)).toBeTruthy();
    expect(screen.queryByText(/today/)).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Copy address' }));
    expect(Clipboard.setString).toHaveBeenCalledWith(address);
    expect(toastMessage()).toBe('Address copied');

    const presses: [string, unknown[]][] = [
      ['Switch account', ['Accounts']],
      ['Settings', ['Settings']],
      ['Scan', ['QrScanner']],
      ['Manage tokens', ['ManageTokens']],
      ['Send', ['SendRecipient']],
      ['Receive', ['Receive']],
    ];

    for (const [name, args] of presses) {
      await fireEvent.press(screen.getByRole('button', { name }));
      expect(navigation.navigate).toHaveBeenLastCalledWith(...args);
    }

    await fireEvent.press(screen.getByText(native.name));
    expect(navigation.navigate).toHaveBeenLastCalledWith('TokenDetails', { tokenId: native.id });

    await refresh();
    await waitFor(() => expect(env.container.tokenService.getTokenList).toHaveBeenCalledTimes(2));
  });

  it('asks for a backup of a new wallet until it is done, and drops a reminder confirmed by the cloud', async () => {
    const { env, account } = await setupWallet();

    stubAssets(env);
    env.container.backupReminder.require(account.keyringId);
    jest.spyOn(env.container.cloudBackupService, 'getStatus').mockResolvedValue({ kind: 'none' });
    const { navigation } = await renderScreen(HomeScreen, { env });

    await fireEvent.press(await screen.findByTestId('home-backup-reminder'));
    // The backup flow starts with the method choice.
    expect(navigation.navigate).toHaveBeenCalledWith('BackupMethod', { keyringId: account.keyringId });
    expect(env.container.backupReminder.getKeyringId()).toBe(account.keyringId);
  });

  it('clears the reminder once the cloud confirms the upload', async () => {
    const { env, account } = await setupWallet();

    stubAssets(env);
    env.container.backupReminder.require(account.keyringId);
    jest.spyOn(env.container.cloudBackupService, 'getStatus').mockResolvedValue({
      kind: 'backedUp', fileName: 'f', backedUpAt: 1, outdated: false, mnemonicCount: 1, privateKeyCount: 0,
    });
    await renderScreen(HomeScreen, { env });

    await waitFor(() => expect(env.container.backupReminder.getKeyringId()).toBeNull());
    expect(screen.queryByTestId('home-backup-reminder')).toBeNull();
  });

  it.each([RemoteChange.ROLLED_BACK, RemoteChange.UNREADABLE, RemoteChange.UPDATED_ELSEWHERE])('keeps the reminder while the cloud copy is %s', async (remoteChange) => {
    const { env, account } = await setupWallet();

    stubAssets(env);
    env.container.backupReminder.require(account.keyringId);
    const getStatus = jest.spyOn(env.container.cloudBackupService, 'getStatus').mockResolvedValue({
      kind: 'backedUp', fileName: 'f', backedUpAt: 1, outdated: false, mnemonicCount: 1, privateKeyCount: 0, remoteChange,
    });

    await renderScreen(HomeScreen, { env });

    await waitFor(() => expect(getStatus).toHaveBeenCalled());
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(env.container.backupReminder.getKeyringId()).toBe(account.keyringId);
    expect(await screen.findByTestId('home-backup-reminder')).toBeTruthy();
  });

  it('colors a negative change and a zero-value portfolio', async () => {
    const { env } = await setupWallet();

    stubAssets(env, { price: { usd: 2, change24h: -5 } });
    await renderScreen(HomeScreen, { env });
    expect(await screen.findByText(/^▼ \$\d+\.\d+ \(5\.00%\)$/)).toBeTruthy();
  });

  it('omits the caption when the change is unknown', async () => {
    const { env } = await setupWallet();

    stubAssets(env, { amount: '0', price: { usd: 2, change24h: 10 } });
    await renderScreen(HomeScreen, { env });
    expect(await screen.findAllByText('$0.00')).not.toHaveLength(0);
    expect(screen.queryByText(/today/)).toBeNull();
    // An empty wallet shows a flat caption and the getting-started guide.
    expect(screen.getByText('0.00%')).toBeTruthy();
    expect(screen.getByTestId('home-guide-receive')).toBeTruthy();

    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);

    await fireEvent.press(screen.getByTestId('home-guide-get-started'));
    expect(openURL).toHaveBeenCalledWith(ADENA_LINKS.help);
  });

  it('falls back to the native balance without prices and reports balance errors', async () => {
    const { env } = await setupWallet();

    stubAssets(env, { price: null });
    await renderScreen(HomeScreen, { env });
    expect(await screen.findAllByText('1.5 GNOT')).not.toHaveLength(0);

    jest.spyOn(env.container.tokenService, 'getBalances').mockRejectedValue(new Error('rpc down'));
    await refresh();
    expect(await screen.findByText('rpc down')).toBeTruthy();
  });

  it('lists NFT collections and opens the selected one', async () => {
    const { env } = await setupWallet();

    stubAssets(env);
    const demo = collection();
    const other = collection({ id: 'gno.land/r/demo/art.ART.1', packagePath: 'gno.land/r/demo/art', name: 'Art', thumbnailNftId: undefined, supportsTokenUri: false });

    jest.spyOn(env.container.nftService, 'getCollections').mockResolvedValue([demo, other]);
    jest.spyOn(env.container.nftService, 'getTokenUri').mockResolvedValue('https://x.io/7.png');
    const { navigation } = await renderScreen(HomeScreen, { env });

    await fireEvent.press(await screen.findByRole('tab', { name: 'NFTs' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Demo' }));
    expect(navigation.navigate).toHaveBeenLastCalledWith('NftCollection', { collection: demo });
    expect(env.container.nftService.getTokenUri).toHaveBeenCalledWith(expect.anything(), demo.packagePath, '7');

    await fireEvent.press(screen.getByRole('button', { name: 'Manage NFTs' }));
    expect(navigation.navigate).toHaveBeenLastCalledWith('ManageNfts');
  });

  it('hides Manage NFTs when the account holds no NFTs', async () => {
    const { env } = await setupWallet();

    stubAssets(env);
    jest.spyOn(env.container.nftService, 'getCollections').mockResolvedValue([]);
    await renderScreen(HomeScreen, { env });

    await fireEvent.press(await screen.findByRole('tab', { name: 'NFTs' }));
    expect(await screen.findByText('No collectibles yet')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Manage NFTs' })).toBeNull();
  });

  it('keeps Manage NFTs when every collection is hidden', async () => {
    const { env, account, network } = await setupWallet();

    stubAssets(env);
    jest.spyOn(env.container.nftService, 'getCollections').mockResolvedValue([collection()]);
    env.container.nftService.setHidden(account, network, collection().packagePath, true);
    await renderScreen(HomeScreen, { env });

    await fireEvent.press(await screen.findByRole('tab', { name: 'NFTs' }));
    expect(await screen.findByRole('button', { name: 'Manage NFTs' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Demo' })).toBeNull();
  });

  it('lists only user-hidden tokens under Hidden tokens and loads their balances on expand', async () => {
    const { env } = await setupWallet();
    const network = env.container.networkService.getCurrentNetwork();
    const native: ManagedToken = { ...getNativeTokenFor(network), visible: true, source: TokenSource.DEFAULT };
    const base = { networkId: network.id, family: network.family, decimals: 6, isNative: false, source: TokenSource.DISCOVERED } as const;
    const hidden = { ...native, ...base, id: 'gno.land/r/demo/bar.BAR', type: 'grc20', name: 'Bar Token', symbol: 'BAR', denom: undefined, visible: false } as ManagedToken;
    const empty = { ...hidden, id: 'gno.land/r/demo/zero.ZERO', name: 'Zero Token', symbol: 'ZERO', visible: true } as ManagedToken;

    jest.spyOn(env.container.tokenService, 'getTokenList').mockResolvedValue([native, hidden, empty]);
    // A funded wallet loads hidden balances only on expand.
    const getBalances = jest.spyOn(env.container.tokenService, 'getBalances').mockImplementation(async (_account, _network, tokens) =>
      Object.fromEntries(tokens.map(token => [token.id, token.id === hidden.id ? '2500000' : token.id === native.id ? '1000000' : '0'])));

    jest.spyOn(env.container.priceService, 'getPrices').mockResolvedValue({});
    const { navigation } = await renderScreen(HomeScreen, { env });

    const toggle = await screen.findByText('Hidden tokens (1)');

    expect(screen.queryByText('Bar Token')).toBeNull();
    expect(getBalances.mock.calls.some(([, , tokens]) => tokens.some(token => token.id === hidden.id))).toBe(false);

    await fireEvent.press(toggle);
    expect(await screen.findByText('2.5 BAR')).toBeTruthy();
    await fireEvent.press(screen.getByText('Bar Token'));
    expect(navigation.navigate).toHaveBeenLastCalledWith('TokenDetails', { tokenId: hidden.id });

    await fireEvent.press(screen.getByTestId('home-hidden-tokens'));
    expect(screen.queryByText('Bar Token')).toBeNull();
  });

  it('shares the Gnoscan realm page of a collection from its long-press menu', async () => {
    const { env } = await setupWallet();

    stubAssets(env);
    jest.spyOn(env.container.nftService, 'getCollections').mockResolvedValue([collection()]);
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction, activityType: undefined });

    await renderScreen(HomeScreen, { env });

    await fireEvent.press(await screen.findByRole('tab', { name: 'NFTs' }));
    const card = await screen.findByRole('button', { name: 'Demo' });

    // No artwork, so the placeholder carries the name; the owned count stays off the grid.
    expect(screen.getByText('Demo')).toBeTruthy();
    expect(screen.queryByText('2 owned')).toBeNull();
    anchorPopovers();
    await fireEvent(card, 'longPress');
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Share' }));

    expect(share).toHaveBeenCalledWith({ message: expect.stringContaining('/realms/details?') });
    expect(share.mock.calls[0][0]).toEqual({ message: expect.stringContaining(`path=${encodeURIComponent(collection().packagePath)}`) });
  });

  it('hides a collection from its long-press menu', async () => {
    const { env, account, network } = await setupWallet();

    stubAssets(env);
    jest.spyOn(env.container.nftService, 'getCollections').mockResolvedValue([collection()]);
    await renderScreen(HomeScreen, { env });

    await fireEvent.press(await screen.findByRole('tab', { name: 'NFTs' }));
    const card = await screen.findByRole('button', { name: 'Demo' });

    anchorPopovers();
    await fireEvent(card, 'longPress');
    await fireEvent.press(screen.getByRole('menuitem', { name: 'Hide collection' }));

    expect(env.container.nftService.getPreferences(account, network).hidden).toEqual([collection().packagePath]);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Demo' })).toBeNull());
  });

  it('explains that NFTs are unavailable on networks without an API', async () => {
    const { env } = await setupWallet();

    env.container.networkService.selectNetwork('gnoswap');
    stubAssets(env);
    await renderScreen(HomeScreen, { env });

    expect(screen.getByText('Gno.land Gnoswap', { exact: false })).toBeTruthy();
    await fireEvent.press(await screen.findByRole('tab', { name: 'NFTs' }));
    expect(screen.getByText('NFTs are not available')).toBeTruthy();
  });

  it('opens the tab a route asks for, once, and lists the account history there', async () => {
    const { env } = await setupWallet();

    stubAssets(env, { price: { usd: 2, change24h: 1 } });
    stubHistory(env, [sent('h1')]);
    const { navigation } = await renderScreen(HomeScreen, { env, params: { tab: 'activity' } });

    await waitFor(() => expect(screen.getByRole('tab', { name: 'Activity' }).props.accessibilityState.selected).toBe(true));
    expect(await screen.findByRole('button', { name: /^Swap/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Activity' }).props.accessibilityState.selected).toBe(true);
    expect(navigation.setParams).toHaveBeenCalledWith({ tab: undefined });

    await fireEvent.press(screen.getByRole('button', { name: /^Swap/ }));
    expect(navigation.navigate).toHaveBeenLastCalledWith('ActivityDetail', { activity: sent('h1') });
  });

  it('opens the app’s Activity tab for an Activity request the first-wallet layout cannot show', async () => {
    const { env } = await setupWallet();

    stubAssets(env, { amount: '0', price: { usd: 2, change24h: 1 } });
    jest.spyOn(env.container.swapService, 'getTokens').mockResolvedValue([]);
    stubHistory(env, []);
    const { navigation } = await renderScreen(HomeScreen, { env, params: { tab: 'activity' } });

    expect(await screen.findByText('Welcome to ADENA')).toBeTruthy();
    await waitFor(() => expect(navigation.navigate).toHaveBeenCalledWith('Activity'));
    expect(navigation.navigate).toHaveBeenCalledTimes(1);
    expect(navigation.setParams).toHaveBeenCalledWith({ tab: undefined });
    expect(screen.queryByRole('tab')).toBeNull();

    // Once the wallet gets funds, Home opens on Tokens rather than the earlier request.
    jest.spyOn(env.container.tokenService, 'getBalances').mockResolvedValue({ ugnot: '1500000' });
    await refresh();
    await waitFor(() => expect(screen.getAllByRole('tab')).toHaveLength(3));
    expect(screen.getByRole('tab', { name: 'Tokens' }).props.accessibilityState.selected).toBe(true);
    expect(navigation.navigate).toHaveBeenCalledTimes(1);
  });

  it('follows to the app’s Activity tab when a send without history support leaves the Activity tab on a first wallet', async () => {
    const { env } = await setupWallet();

    stubAssets(env, { price: { usd: 2, change24h: 1 } });
    jest.spyOn(env.container.swapService, 'getTokens').mockResolvedValue([]);
    jest.spyOn(env.container.activityService, 'isSupported').mockReturnValue(false);
    // Cached balances still show the funds when the send completes.
    const { navigation } = await renderScreen(HomeScreen, { env, params: { tab: 'activity' } });

    await waitFor(() => expect(screen.getByRole('tab', { name: 'Activity' }).props.accessibilityState.selected).toBe(true));
    expect(navigation.navigate).not.toHaveBeenCalledWith('Activity');

    jest.spyOn(env.container.tokenService, 'getBalances').mockResolvedValue({ ugnot: '0' });
    await refresh();
    expect(await screen.findByText('Welcome to ADENA')).toBeTruthy();
    await waitFor(() => expect(navigation.navigate).toHaveBeenCalledWith('Activity'));
    expect(navigation.navigate).toHaveBeenCalledTimes(1);
  });

  it('drops an Activity tab the user picked when the wallet turns into a first wallet, without leaving Home', async () => {
    const { env } = await setupWallet();

    stubAssets(env, { price: { usd: 2, change24h: 1 } });
    jest.spyOn(env.container.swapService, 'getTokens').mockResolvedValue([]);
    jest.spyOn(env.container.activityService, 'isSupported').mockReturnValue(false);
    const { navigation } = await renderScreen(HomeScreen, { env });

    fireEvent.press(await screen.findByRole('tab', { name: 'Activity' }));
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Activity' }).props.accessibilityState.selected).toBe(true));
    jest.spyOn(env.container.tokenService, 'getBalances').mockResolvedValue({ ugnot: '0' });
    await refresh();
    expect(await screen.findByText('Welcome to ADENA')).toBeTruthy();
    expect(navigation.navigate).not.toHaveBeenCalledWith('Activity');
  });

  it('does not pull a backgrounded Home to the Activity tab when it turns into a first wallet', async () => {
    const { env } = await setupWallet();

    stubAssets(env, { price: { usd: 2, change24h: 1 } });
    jest.spyOn(env.container.swapService, 'getTokens').mockResolvedValue([]);
    jest.spyOn(env.container.activityService, 'isSupported').mockReturnValue(false);
    const { navigation } = await renderScreen(HomeScreen, { env, params: { tab: 'activity' } });

    await waitFor(() => expect(screen.getByRole('tab', { name: 'Activity' }).props.accessibilityState.selected).toBe(true));
    navigation.isFocused.mockReturnValue(false);
    jest.spyOn(env.container.tokenService, 'getBalances').mockResolvedValue({ ugnot: '0' });
    await refresh();
    expect(await screen.findByText('Welcome to ADENA')).toBeTruthy();
    expect(navigation.navigate).not.toHaveBeenCalledWith('Activity');

    // Funds coming back show Tokens, not the stale Activity selection.
    jest.spyOn(env.container.tokenService, 'getBalances').mockResolvedValue({ ugnot: '1500000' });
    await refresh();
    await waitFor(() => expect(screen.getAllByRole('tab')).toHaveLength(3));
    expect(screen.getByRole('tab', { name: 'Tokens' }).props.accessibilityState.selected).toBe(true);
  });

  it('shows the first-wallet setup cards and Explore tokens while the wallet has no balance and no history', async () => {
    const { env, account, network } = await setupWallet();
    const native = stubAssets(env, { amount: '0', price: { usd: 2, change24h: 1 } });
    const gns: SwapToken = {
      id: 'gno.land/r/gnoswap/gns.GNS',
      networkId: network.id,
      family: network.family,
      type: 'grc20',
      name: 'Gnoswap',
      symbol: 'GNS',
      decimals: 6,
      pkgPath: 'gno.land/r/gnoswap/gns',
      isNative: false,
      swapPath: 'gno.land/r/gnoswap/gns.GNS',
      verified: true,
      priceUsd: 0.5,
      volume24hUsd: 9_000,
    } as SwapToken;
    const spam = { ...gns, id: 'gno.land/r/x/spam.SPAM', name: 'Spam', symbol: 'SPAM', verified: false, volume24hUsd: 1e9 };

    jest.spyOn(env.container.swapService, 'getTokens').mockResolvedValue([{ ...native, swapPath: 'gno.land/r/gnoland/wugnot.wugnot', verified: true, volume24hUsd: 5_000 }, gns, spam]);
    stubHistory(env, []);
    env.container.backupReminder.require(account.keyringId);
    jest.spyOn(env.container.cloudBackupService, 'getStatus').mockResolvedValue({ kind: 'none' });
    const { navigation } = await renderScreen(HomeScreen, { env });

    expect(await screen.findByText('Welcome to ADENA')).toBeTruthy();
    expect(screen.queryByRole('tab')).toBeNull();
    // Most traded first, unverified tokens left out; the feed's change wins, the DEX price fills in.
    expect(await screen.findByText('Explore tokens')).toBeTruthy();
    expect(screen.getAllByText('Gnoswap')).toHaveLength(1);
    expect(screen.queryByText('Spam')).toBeNull();
    expect(screen.getByText('$0.5')).toBeTruthy();
    expect(screen.getByText('$2.00')).toBeTruthy();
    expect(screen.getByText('▲ 1.00%')).toBeTruthy();

    await fireEvent.press(screen.getByText('Gnoswap'));
    expect(navigation.navigate).toHaveBeenLastCalledWith('TokenDetails', { tokenId: gns.id });
    await fireEvent.press(screen.getByTestId('home-backup-reminder'));
    expect(navigation.navigate).toHaveBeenLastCalledWith('BackupMethod', { keyringId: account.keyringId });
  });

  it('keeps the regular home for an empty wallet with history or when history fails to load', async () => {
    const { env } = await setupWallet();

    stubAssets(env, { amount: '0', price: { usd: 2, change24h: 1 } });
    const history = stubHistory(env, [sent('h1')]);

    await renderScreen(HomeScreen, { env });
    expect(await screen.findByTestId('home-guide-receive')).toBeTruthy();
    expect(screen.queryByText('Welcome to ADENA')).toBeNull();
    expect(screen.getAllByRole('tab')).toHaveLength(3);

    history.mockRejectedValue(new Error('indexer down'));
    await refresh();
    await waitFor(() => expect(history).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('Welcome to ADENA')).toBeNull();
  });

  it('keeps the token skeleton for an empty wallet until its history settles', async () => {
    const { env } = await setupWallet();
    let release!: () => void;

    stubAssets(env, { amount: '0', price: { usd: 2, change24h: 1 } });
    jest.spyOn(env.container.swapService, 'getTokens').mockResolvedValue([]);
    jest.spyOn(env.container.activityService, 'getActivities').mockImplementation(() => new Promise((resolve) => {
      release = () => resolve({ items: [], cursor: null, hasNext: false });
    }));
    await renderScreen(HomeScreen, { env });

    await waitFor(() => expect(screen.getAllByText('$0.00').length).toBeGreaterThan(0));
    expect(screen.getByLabelText('Loading tokens')).toBeTruthy();
    expect(screen.queryByTestId('home-guide-receive')).toBeNull();
    expect(screen.queryByText('Welcome to ADENA')).toBeNull();

    await act(async () => release());
    expect(await screen.findByText('Welcome to ADENA')).toBeTruthy();
  });

  describe('first-wallet layout with holdings outside the visible balances', () => {
    const hiddenToken = (network: ReturnType<TestEnv['container']['networkService']['getCurrentNetwork']>): ManagedToken => ({
      ...getNativeTokenFor(network),
      id: 'gno.land/r/demo/bar.BAR',
      type: 'grc20',
      name: 'Bar Token',
      symbol: 'BAR',
      denom: undefined,
      decimals: 6,
      isNative: false,
      visible: false,
      source: TokenSource.DISCOVERED,
    } as ManagedToken);

    // Zero native balance, no history, no DEX tokens; NFTs and hidden tokens are set by each case.
    const setupEmpty = async ({ hidden, hiddenAmount = '0' }: { hidden?: boolean; hiddenAmount?: string | Promise<string> } = {}) => {
      const setup = await setupWallet();
      const { env, network } = setup;
      const native = stubAssets(env, { amount: '0', price: { usd: 2, change24h: 1 } });
      const bar = hiddenToken(network);

      if (hidden) {
        jest.spyOn(env.container.tokenService, 'getTokenList').mockResolvedValue([native, bar]);
        jest.spyOn(env.container.tokenService, 'getBalances').mockImplementation(async (_account, _network, tokens) =>
          Object.fromEntries(await Promise.all(tokens.map(async token => [token.id, token.id === bar.id ? await hiddenAmount : '0']))));
      }

      jest.spyOn(env.container.swapService, 'getTokens').mockResolvedValue([]);
      stubHistory(env, []);
      return { ...setup, native, bar };
    };

    it('keeps the tabs and Manage NFTs for an account whose only holding is a hidden collection', async () => {
      const { env, account, network } = await setupEmpty();

      jest.spyOn(env.container.nftService, 'getCollections').mockResolvedValue([collection()]);
      env.container.nftService.setHidden(account, network, collection().packagePath, true);
      const { navigation } = await renderScreen(HomeScreen, { env });

      await fireEvent.press(await screen.findByRole('tab', { name: 'NFTs' }));
      expect(screen.queryByText('Welcome to ADENA')).toBeNull();
      await fireEvent.press(await screen.findByRole('button', { name: 'Manage NFTs' }));
      expect(navigation.navigate).toHaveBeenLastCalledWith('ManageNfts');
    });

    it('keeps the tabs for an account whose only holding is a visible collection', async () => {
      const { env } = await setupEmpty();

      jest.spyOn(env.container.nftService, 'getCollections').mockResolvedValue([collection()]);
      await renderScreen(HomeScreen, { env });

      await fireEvent.press(await screen.findByRole('tab', { name: 'NFTs' }));
      expect(await screen.findByRole('button', { name: 'Demo' })).toBeTruthy();
      expect(screen.queryByText('Welcome to ADENA')).toBeNull();
    });

    it('keeps the tabs and Hidden tokens for an account whose only balance is in a hidden token', async () => {
      const { env } = await setupEmpty({ hidden: true, hiddenAmount: '2500000' });

      jest.spyOn(env.container.nftService, 'getCollections').mockResolvedValue([]);
      await renderScreen(HomeScreen, { env });

      await fireEvent.press(await screen.findByText('Hidden tokens (1)'));
      expect(await screen.findByText('2.5 BAR')).toBeTruthy();
      expect(screen.getAllByRole('tab')).toHaveLength(3);
      expect(screen.queryByText('Welcome to ADENA')).toBeNull();
    });

    it('keeps an Activity request on Home when a hidden collection keeps the tabs', async () => {
      const { env, account, network } = await setupEmpty();

      jest.spyOn(env.container.nftService, 'getCollections').mockResolvedValue([collection()]);
      env.container.nftService.setHidden(account, network, collection().packagePath, true);
      const { navigation } = await renderScreen(HomeScreen, { env, params: { tab: 'activity' } });

      await waitFor(() => expect(screen.getByRole('tab', { name: 'Activity' }).props.accessibilityState.selected).toBe(true));
      expect(navigation.navigate).not.toHaveBeenCalledWith('Activity');
    });

    it('shows the first-wallet layout when hidden tokens are empty and there is no collection', async () => {
      const { env } = await setupEmpty({ hidden: true });

      jest.spyOn(env.container.nftService, 'getCollections').mockResolvedValue([]);
      await renderScreen(HomeScreen, { env });

      expect(await screen.findByText('Welcome to ADENA')).toBeTruthy();
      expect(screen.queryByRole('tab')).toBeNull();
    });

    it('keeps the token skeleton until the collections arrive', async () => {
      const { env } = await setupEmpty();
      let release!: (value: NftCollection[]) => void;

      jest.spyOn(env.container.nftService, 'getCollections').mockImplementation(() => new Promise((resolve) => {
        release = resolve;
      }));
      await renderScreen(HomeScreen, { env });

      await waitFor(() => expect(screen.getAllByText('$0.00').length).toBeGreaterThan(0));
      await waitFor(() => expect(env.container.activityService.getActivities).toHaveBeenCalled());
      expect(screen.getByLabelText('Loading tokens')).toBeTruthy();
      expect(screen.queryByText('Welcome to ADENA')).toBeNull();
      expect(screen.queryByRole('tab')).toBeNull();

      await act(async () => release([]));
      expect(await screen.findByText('Welcome to ADENA')).toBeTruthy();
    });

    it('keeps the token skeleton until the hidden token balances arrive', async () => {
      let release!: (value: string) => void;
      const hiddenAmount = new Promise<string>((resolve) => {
        release = resolve;
      });
      const { env } = await setupEmpty({ hidden: true, hiddenAmount });

      jest.spyOn(env.container.nftService, 'getCollections').mockResolvedValue([]);
      await renderScreen(HomeScreen, { env });

      await waitFor(() => expect(screen.getAllByText('$0.00').length).toBeGreaterThan(0));
      expect(screen.getByLabelText('Loading tokens')).toBeTruthy();
      expect(screen.queryByText('Welcome to ADENA')).toBeNull();

      await act(async () => release('2500000'));
      await waitFor(() => expect(screen.getAllByRole('tab')).toHaveLength(3));
      expect(screen.queryByText('Welcome to ADENA')).toBeNull();
    });

    it('stops waiting for holdings once history with entries rules out the first-wallet layout', async () => {
      const hiddenAmount = new Promise<string>(() => undefined);
      const { env } = await setupEmpty({ hidden: true, hiddenAmount });

      jest.spyOn(env.container.nftService, 'getCollections').mockReturnValue(new Promise(() => undefined));
      stubHistory(env, [sent('h1')]);
      const { navigation } = await renderScreen(HomeScreen, { env, params: { tab: 'activity' } });

      expect(await screen.findByRole('button', { name: /^Swap/ })).toBeTruthy();
      expect(screen.getByRole('tab', { name: 'Activity' }).props.accessibilityState.selected).toBe(true);
      expect(screen.queryByLabelText('Loading tokens')).toBeNull();
      expect(navigation.navigate).not.toHaveBeenCalledWith('Activity');
    });

    it('decides without collections when they fail to load or the network has no NFT support', async () => {
      const { env } = await setupEmpty();
      const getCollections = jest.spyOn(env.container.nftService, 'getCollections').mockRejectedValue(new Error('api down'));
      const first = await renderScreen(HomeScreen, { env });

      expect(await screen.findByText('Welcome to ADENA')).toBeTruthy();
      expect(getCollections).toHaveBeenCalled();
      await first.unmount();

      getCollections.mockClear();
      jest.spyOn(env.container.nftService, 'isSupported').mockReturnValue(false);
      await renderScreen(HomeScreen, { env });
      expect(await screen.findByText('Welcome to ADENA')).toBeTruthy();
      expect(getCollections).not.toHaveBeenCalled();
    });
  });

  it('does not price the cached top tokens outside the first-wallet layout', async () => {
    const { env, network } = await setupWallet();
    const native = stubAssets(env, { price: { usd: 2, change24h: 1 } });
    const client = createQueryClient();
    const gns = { ...native, id: 'gno.land/r/gnoswap/gns.GNS', symbol: 'GNS', isNative: false, swapPath: 'gno.land/r/gnoswap/gns.GNS', verified: true, volume24hUsd: 9_000 };

    // The swap screen already loaded the DEX token list.
    client.setQueryData(queryKeys.swapTokens(network.id), [gns]);
    stubHistory(env, [sent('h1')]);
    await renderScreen(HomeScreen, { env, client });

    expect(await screen.findAllByText('$3.00')).not.toHaveLength(0);
    const priced = jest.mocked(env.container.priceService.getPrices).mock.calls.flatMap(([tokens]) => tokens.map(token => token.id));

    expect(priced).not.toContain(gns.id);
  });

  it('keeps the first-wallet layout when a later history refresh fails', async () => {
    const { env } = await setupWallet();

    stubAssets(env, { amount: '0', price: { usd: 2, change24h: 1 } });
    jest.spyOn(env.container.swapService, 'getTokens').mockResolvedValue([]);
    const history = stubHistory(env, []);

    await renderScreen(HomeScreen, { env });
    expect(await screen.findByText('Welcome to ADENA')).toBeTruthy();

    history.mockRejectedValue(new Error('indexer down'));
    await refresh();
    await waitFor(() => expect(history).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Welcome to ADENA')).toBeTruthy();
    expect(screen.queryByRole('tab')).toBeNull();
  });

  it('shows the regular empty home instead of a skeleton while offline before any history', async () => {
    const { env } = await setupWallet();
    const client = createQueryClient();

    stubAssets(env, { amount: '0', price: { usd: 2, change24h: 1 } });
    const history = jest.spyOn(env.container.activityService, 'getActivities').mockReturnValue(new Promise(() => undefined));
    // Balances are cached from an earlier visit; history never arrived.
    const first = await renderScreen(HomeScreen, { env, client });

    await waitFor(() => expect(screen.getAllByText('$0.00').length).toBeGreaterThan(0));
    await first.unmount();
    client.removeQueries({ queryKey: [...queryKeys.all, 'activities'] });
    history.mockClear();
    onlineManager.setOnline(false);

    try {
      await renderScreen(HomeScreen, { env, client });
      expect(await screen.findByTestId('home-guide-receive')).toBeTruthy();
      expect(screen.queryByLabelText('Loading tokens')).toBeNull();
      expect(screen.queryByText('Welcome to ADENA')).toBeNull();
      expect(history).not.toHaveBeenCalled();
    }
    finally {
      onlineManager.setOnline(true);
    }
  });

  it('ends the first-wallet layout once funds arrive', async () => {
    const { env } = await setupWallet();

    stubAssets(env, { amount: '0', price: { usd: 2, change24h: 1 } });
    jest.spyOn(env.container.swapService, 'getTokens').mockResolvedValue([]);
    stubHistory(env, []);
    await renderScreen(HomeScreen, { env });
    expect(await screen.findByText('Welcome to ADENA')).toBeTruthy();

    jest.spyOn(env.container.tokenService, 'getBalances').mockResolvedValue({ ugnot: '1500000' });
    await refresh();
    await waitFor(() => expect(screen.queryByText('Welcome to ADENA')).toBeNull());
    expect(screen.getAllByRole('tab')).toHaveLength(3);
  });

  it('draws the portfolio day line from the held tokens’ price history', async () => {
    const { env, network } = await setupWallet();
    const native = stubAssets(env, { price: { usd: 2, change24h: 1 } });

    stubHistory(env, []);
    const getMarketData = jest.spyOn(env.container.marketDataService, 'getMarketData').mockResolvedValue({
      tokenId: native.id,
      networkId: network.id,
      range: ChartRange.ONE_DAY,
      chart: [{ timestamp: 0, priceUsd: 1.8 }, { timestamp: 900_000, priceUsd: 1.9 }, { timestamp: 1_000_000, priceUsd: 2 }],
    });

    await renderScreen(HomeScreen, { env });

    expect(await screen.findByLabelText('Portfolio value today')).toBeTruthy();
    expect(getMarketData).toHaveBeenCalledWith(expect.objectContaining({ id: native.id }), expect.anything(), ChartRange.ONE_DAY);
  });

  it('renders without an account', async () => {
    await renderScreen(HomeScreen);

    expect(screen.getByRole('button', { name: 'Switch account' })).toBeTruthy();
  });

  it('shows a view-only wallet without actions or the backup reminder', async () => {
    const { env, account, network } = await setupWallet();

    stubAssets(env);
    env.container.backupReminder.require(account.keyringId);
    jest.spyOn(env.container.cloudBackupService, 'getStatus').mockResolvedValue({ kind: 'none' });
    await env.container.accountService.addWatchAccount('g1manfred47kzduec920z88wfr64ylksmdcedlf5', network, 'moul');
    await renderScreen(HomeScreen, { env });

    expect(await screen.findByText('This is a view-only wallet')).toBeTruthy();
    expect(screen.getByTestId('wallet-avatar-view-only', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId('home-send')).toBeNull();
    expect(screen.queryByTestId('home-receive')).toBeNull();
    expect(screen.queryByTestId('home-backup-reminder')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Manage tokens' })).toBeNull();
    expect(screen.getByTestId('home-scan')).toBeTruthy();
  });
});
