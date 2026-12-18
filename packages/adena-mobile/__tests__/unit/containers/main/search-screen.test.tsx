import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SearchScreen } from '../../../../src/containers/main/search-screen';
import { Account } from '../../../../src/domain/account';
import { ChainFamily, Network } from '../../../../src/domain/network';
import { NftCollection } from '../../../../src/domain/nft';
import { ManagedToken, Token, TokenSource, TokenType } from '../../../../src/domain/token';
import { useUnlistedToken } from '../../../../src/hooks/use-unlisted-token';
import { StorageFavoriteRepository } from '../../../../src/repositories/favorite.repository';
import { FavoriteService } from '../../../../src/services/favorite.service';
import { MemoryKeyValueStore } from '../../../../src/storage/memory-key-value-store';
import { useSessionStore } from '../../../../src/stores/session.store';
import { ACCOUNT, createWrapper, NETWORK } from '../../../helpers/query-wrapper';

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const OTHER: Network = { ...NETWORK, id: 'gno-other', networkName: 'Other' };
const CUSTOM: Network = { ...NETWORK, id: 'custom:x', networkName: 'Custom', isCustom: true };
const SAVINGS: Account = { ...ACCOUNT, id: 'acc-2', name: 'Gnome Savings', avatarColor: 'teal' };
const CONTACT_ADDRESS = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';

const GNOT_BASE = { id: 'ugnot', family: NETWORK.family, type: TokenType.NATIVE, name: 'Gno.land', symbol: 'GNOT', decimals: 6, isNative: true };

const token = (networkId: string, overrides: Partial<Token> = {}): ManagedToken => ({ ...GNOT_BASE, networkId, visible: true, source: TokenSource.DEFAULT, ...overrides });
const REGISTRY_TOKEN: Token = { ...token(NETWORK.id), id: 'gno.land/r/demo/gnome.GNOME', type: TokenType.GRC20, name: 'Gnome Token', symbol: 'GNOME', isNative: false };
const COLLECTION: NftCollection = { id: 'gno.land/r/demo/gnomes', packagePath: 'gno.land/r/demo/gnomes', name: 'Gnome Punks', symbol: 'GP', ownedCount: 1, supportsTokenUri: false, supportsMetadata: false };

const HIDDEN: NftCollection = { ...COLLECTION, id: 'gno.land/r/demo/gnomes2', packagePath: 'gno.land/r/demo/gnomes2', name: 'Gnome Hidden' };

const GNS = { ...REGISTRY_TOKEN, id: 'gno.land/r/gnoswap/gns.GNS', name: 'Gnoswap', symbol: 'GNS', swapPath: 'gno.land/r/gnoswap/gns.GNS', verified: true, priceUsd: 0.3851, volume24hUsd: 481_680 };
const SWAP_GNOT = { ...token(NETWORK.id), swapPath: 'gno.land/r/gnoland/wugnot.wugnot', verified: true, priceUsd: 1, volume24hUsd: 1_020_000 };

// Beyond the loaded registry pages; only a full key finds it.
const FOO_KEY = 'gno.land/r/demo/foo20.FOO';
const FOO: Token = { ...REGISTRY_TOKEN, id: FOO_KEY, name: 'Foo Token', symbol: 'FOO' };
const COSMOS: Network = { ...NETWORK, id: 'cosmos-test', family: ChainFamily.COSMOS, addressPrefix: 'cosmos' };

const deferred = <T, >() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });

  return { promise, resolve };
};

type ResolveUsername = (input: string) => Promise<{ address: string; username?: string }>;

const lookupMock = (impl: (tokenId: string, network: Network) => Promise<Token | null> = async () => null) => jest.fn(impl);

const setup = async ({
  current = { network: NETWORK },
  findToken = lookupMock(),
  getTokenList = async (): Promise<ManagedToken[]> => [token(NETWORK.id)],
  searchTokens = jest.fn(async (_network: Network, _keyword: string): Promise<Token[]> => []),
  favoriteTokenIds = [] as string[],
  resolveUsername = jest.fn(async () => {
    throw new Error('not found');
  }) as ResolveUsername,
} = {}) => {
  const selectNetwork = jest.fn();
  const getCachedTokenList = jest.fn((_account: Account, network: Network) => [token(network.id)]);
  const favoriteService = new FavoriteService(new StorageFavoriteRepository(new MemoryKeyValueStore()));
  const { Wrapper } = createWrapper({
    favoriteService,
    accountService: { getCurrentAccount: () => ACCOUNT, getAccounts: () => [ACCOUNT, SAVINGS], getAddress: (account: Account) => `g1${account.id}`, resolveUsername },
    networkService: { getCurrentNetwork: () => current.network, getNetworks: () => [NETWORK, OTHER, CUSTOM], selectNetwork },
    tokenService: {
      getTokenList,
      getCachedTokenList,
      searchRegistry: async () => ({ tokens: [REGISTRY_TOKEN, token(NETWORK.id)], total: 2 }),
    },
    addressBookService: {
      getEntries: () => [{ id: 'c1', name: 'Gnad', address: CONTACT_ADDRESS, createdAt: 0 }],
      getEntriesFor: () => [{ id: 'c1', name: 'Gnad', address: CONTACT_ADDRESS, createdAt: 0 }],
    },
    chainRegistry: { forNetwork: () => ({ isValidAddress: () => true }), assets: () => ({ findToken }) },
    nftService: {
      isSupported: () => true,
      getCollections: async () => [COLLECTION, HIDDEN],
      getPreferences: () => ({ hidden: [HIDDEN.packagePath], pinned: [] }),
      getTokenUri: async () => null,
    },
    exploreService: { isSupported: () => true, searchTokens, getToken: async () => null },
    swapService: { isSupported: () => true, getTokens: async () => [GNS, SWAP_GNOT] },
    priceService: {
      isSupported: () => true,
      getPrices: async () => ({ [`ugnot:${NETWORK.id}`]: { tokenId: 'ugnot', networkId: NETWORK.id, usd: 1.24, change24h: 0.83 } }),
    },
  });

  favoriteTokenIds.forEach(id => favoriteService.toggleToken(NETWORK.id, id));
  const navigation = { goBack: jest.fn(), navigate: jest.fn() };
  const Screen = SearchScreen as unknown as React.ComponentType<{ navigation: unknown; route: unknown }>;

  await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <Wrapper><Screen navigation={navigation} route={{ key: 'Search', name: 'Search' }} /></Wrapper>
    </SafeAreaProvider>,
  );

  return { navigation, selectNetwork, getCachedTokenList, findToken, resolveUsername, searchTokens, Wrapper };
};

const type = (value: string): Promise<void> => fireEvent.changeText(screen.getByLabelText('Search tokens, NFTs, and wallets'), value);

const settle = (): Promise<void> => act(() => new Promise<void>((done) => {
  setTimeout(done, 250);
}));

// Username lookups wait out a longer pause than the other results.
const settleUsername = (): Promise<void> => act(() => new Promise<void>((done) => {
  setTimeout(done, 450);
}));

const search = async (value: string): Promise<void> => {
  await type(value);
  // Debounce plus the query cache settling.
  await settle();
};

describe('SearchScreen', () => {
  afterEach(() => act(() => new Promise<void>((done) => {
    setTimeout(done, 0);
  })));

  it('starts with the most traded tokens by volume and closes from the field', async () => {
    const { navigation } = await setup();

    expect(await screen.findByText('Top tokens')).toBeTruthy();
    expect(screen.getByText('Volume')).toBeTruthy();
    expect(await screen.findByText('▲ 0.83%')).toBeTruthy();
    expect(screen.getByText('$1.24')).toBeTruthy();
    expect(screen.getByText('$1.02M Vol')).toBeTruthy();
    expect(screen.getByText('$0.3851')).toBeTruthy();
    // No top bar; the field's close button leaves the page.
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(screen.getAllByText(/^(Gno\.land|Gnoswap)$/).map(node => node.props.children)).toEqual(['Gno.land', 'Gnoswap']);

    await fireEvent.press(screen.getByText('Gnoswap'));
    await fireEvent.press(screen.getByRole('button', { name: 'Close search' }));

    expect(navigation.navigate).toHaveBeenCalledWith('TokenDetails', { tokenId: GNS.id });
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });

  describe('usernames', () => {
    it('shows the wallet a username resolves to and opens its profile', async () => {
      const resolveUsername = jest.fn(async (input: string) => ({ address: CONTACT_ADDRESS, username: input }));
      const { navigation } = await setup({ resolveUsername });

      await type('gnome');
      await settleUsername();

      expect(resolveUsername).toHaveBeenCalledWith('gnome', NETWORK);
      await fireEvent.press(await screen.findByTestId('search-username-result'));
      expect(navigation.navigate).toHaveBeenLastCalledWith('AccountProfile', { address: CONTACT_ADDRESS });
    });

    it('shows nothing when the lookup fails', async () => {
      const resolveUsername = jest.fn(async () => {
        throw new Error('No user named gnome');
      }) as ResolveUsername;

      await setup({ resolveUsername });
      await type('gnome');
      await settleUsername();

      expect(resolveUsername).toHaveBeenCalled();
      expect(screen.queryByTestId('search-username-result')).toBeNull();
    });

    it('drops an answer that arrives after the query moved on', async () => {
      const pending = deferred<{ address: string; username?: string }>();
      const resolveUsername = jest.fn((input: string) => (input === 'gnome' ? pending.promise : Promise.reject(new Error('not found'))));

      await setup({ resolveUsername });
      await type('gnome');
      await settleUsername();
      await type('gnomes');
      await settleUsername();
      await act(async () => pending.resolve({ address: CONTACT_ADDRESS, username: 'gnome' }));

      expect(screen.queryByTestId('search-username-result')).toBeNull();
    });

    it('hides the previous term\'s wallet while the new term waits for its own lookup', async () => {
      const resolveUsername = jest.fn((input: string) => (input === 'gnome'
        ? Promise.resolve({ address: CONTACT_ADDRESS, username: 'gnome' })
        : new Promise<{ address: string; username?: string }>(() => undefined)));

      await setup({ resolveUsername });
      await type('gnome');
      await settleUsername();
      expect(await screen.findByTestId('search-username-result')).toBeTruthy();

      // Gone as soon as the input changes, before either debounce passes.
      await type('gnomes');
      expect(screen.queryByTestId('search-username-result')).toBeNull();

      await settle();
      expect(screen.queryByTestId('search-username-result')).toBeNull();
    });

    it('waits for the username lookup before showing the no-result state', async () => {
      const pending = deferred<{ address: string; username?: string }>();
      const resolveUsername = jest.fn(() => pending.promise);

      await setup({ resolveUsername });
      await search('zzz');
      expect(screen.queryByText('No results for "zzz"')).toBeNull();

      await settleUsername();
      expect(screen.queryByText('No results for "zzz"')).toBeNull();

      await act(async () => pending.resolve({ address: CONTACT_ADDRESS }));
      expect(await screen.findByText('No results for "zzz"')).toBeTruthy();
    });

    it('skips the lookup for input that cannot be a username', async () => {
      const { resolveUsername } = await setup();

      await type(CONTACT_ADDRESS);
      await settleUsername();

      expect(resolveUsername).not.toHaveBeenCalled();
    });
  });

  it('searches only the current network', async () => {
    const { getCachedTokenList } = await setup();

    await search('gno');

    expect(screen.getByRole('button', { name: 'Gno.land, GNOT' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Gnome Token, GNOME · gno.land/r/demo/gnome' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Gno.land, GNOT · Gno.land Other' })).toBeNull();
    expect(getCachedTokenList).not.toHaveBeenCalled();
  });

  it('opens tokens, wallets and collections', async () => {
    const { navigation } = await setup();

    await search('gn');
    await fireEvent.press(screen.getByRole('button', { name: 'Gno.land, GNOT' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Gnome Token, GNOME · gno.land/r/demo/gnome' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Gnome Punks' }));

    expect(screen.queryByText('Gnome Hidden')).toBeNull();
    expect(navigation.navigate.mock.calls).toEqual([
      ['TokenDetails', { tokenId: 'ugnot' }],
      ['TokenDetails', { tokenId: REGISTRY_TOKEN.id }],
      ['NftCollection', { collection: COLLECTION }],
    ]);
  });

  it('adds gnoscan hits beyond the loaded registry pages and keeps the ones already listed once', async () => {
    const searchTokens = jest.fn(async (_network: Network, _keyword: string): Promise<Token[]> => [REGISTRY_TOKEN, { ...FOO, name: 'Gnoscan Only', symbol: 'GSO' }]);
    const { navigation } = await setup({ searchTokens });

    await search('realmpath');
    await waitFor(() => expect(screen.getByRole('button', { name: /Gnoscan Only, GSO/ })).toBeTruthy());
    expect(searchTokens).toHaveBeenCalledWith(NETWORK, 'realmpath');
    expect(screen.queryAllByRole('button', { name: /^Gnome Token/ })).toHaveLength(1);

    await fireEvent.press(screen.getByRole('button', { name: /Gnoscan Only, GSO/ }));
    expect(navigation.navigate).toHaveBeenCalledWith('TokenDetails', { tokenId: FOO_KEY });
  });

  it('lists favorite tokens with price and change above the top tokens and opens one', async () => {
    const { navigation } = await setup({ favoriteTokenIds: ['ugnot'] });

    await waitFor(() => expect(screen.getByText('Favorite tokens')).toBeTruthy());
    await waitFor(() => expect(screen.getByRole('button', { name: /^GNOT, \$1\.24/ })).toBeTruthy());
    const tree = JSON.stringify(screen.toJSON());

    expect(tree.indexOf('Favorite tokens')).toBeLessThan(tree.indexOf('Top tokens'));
    await fireEvent.press(screen.getByRole('button', { name: /^GNOT, \$1\.24/ }));
    expect(navigation.navigate).toHaveBeenCalledWith('TokenDetails', { tokenId: 'ugnot' });
  });

  it('waits for the gnoscan answer before saying there are no results', async () => {
    const answer = deferred<Token[]>();
    const searchTokens = jest.fn(async (_network: Network, _keyword: string): Promise<Token[]> => answer.promise);

    await setup({ searchTokens });
    await search('qqqq');
    expect(screen.queryByText(/No results for/)).toBeNull();

    await act(async () => answer.resolve([{ ...FOO, name: 'Qqqq Token', symbol: 'QQ' }]));
    await waitFor(() => expect(screen.getByRole('button', { name: /Qqqq Token, QQ/ })).toBeTruthy());
    expect(screen.queryByText(/No results for/)).toBeNull();
  });

  it('keeps wallet addresses out of the gnoscan token search', async () => {
    const { searchTokens } = await setup();

    await search(CONTACT_ADDRESS);
    expect(await screen.findByRole('button', { name: 'g1jg8m...fvsqf5, Contact · Gnad' })).toBeTruthy();
    expect(searchTokens).not.toHaveBeenCalled();

    await search('gnome');
    expect(searchTokens).toHaveBeenCalledWith(NETWORK, 'gnome');
  });

  it('hides the previous term\'s gnoscan rows as soon as the input changes', async () => {
    const searchTokens = jest.fn(async (_network: Network, keyword: string): Promise<Token[]> => (keyword === 'foo' ? [{ ...FOO, name: 'Gnoscan Foo', symbol: 'GF' }] : []));

    await setup({ searchTokens });
    await search('foo');
    expect(await screen.findByRole('button', { name: /Gnoscan Foo, GF/ })).toBeTruthy();

    // Before the debounce fires, the old remote row must not stay tappable under the new input.
    await type('bar');
    expect(screen.queryByRole('button', { name: /Gnoscan Foo, GF/ })).toBeNull();
  });

  it('shows a retryable error instead of "No results" when gnoscan fails, keeping local results', async () => {
    const searchTokens = jest.fn(async (_network: Network, _keyword: string): Promise<Token[]> => {
      throw new Error('gnoscan down');
    });

    await setup({ searchTokens });
    await search('gnome');

    expect(await screen.findByText('Couldn’t search all tokens')).toBeTruthy();
    // Wallet and registry matches stay visible.
    expect(screen.getByRole('button', { name: 'Gnome Token, GNOME · gno.land/r/demo/gnome' })).toBeTruthy();
    expect(screen.queryByText(/No results for/)).toBeNull();

    await search('zzzz');
    expect(await screen.findByText('Couldn’t search all tokens')).toBeTruthy();
    expect(screen.queryByText(/No results for/)).toBeNull();

    const calls = searchTokens.mock.calls.length;

    await fireEvent.press(screen.getByTestId('search-retry'));
    await waitFor(() => expect(searchTokens.mock.calls.length).toBeGreaterThan(calls));
  });

  it('keeps a starred token that only the exact registry lookup can resolve', async () => {
    const findToken = lookupMock(async tokenId => (tokenId === FOO_KEY ? FOO : null));

    await setup({ findToken, favoriteTokenIds: [FOO_KEY] });

    await waitFor(() => expect(screen.getByRole('button', { name: /^FOO/ })).toBeTruthy());
    expect(findToken).toHaveBeenCalledWith(FOO_KEY, NETWORK);
  });

  it('looks accounts up by address, not by name', async () => {
    const { navigation } = await setup();

    await search('gnome sav');
    expect(screen.queryByText('Wallets')).toBeNull();

    await search('g1acc');
    expect(screen.getByRole('button', { name: 'g1acc-1, Your account · A' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'g1acc-2, Your account · Gnome Savings' }));

    await search(CONTACT_ADDRESS.toUpperCase());
    await fireEvent.press(screen.getByRole('button', { name: 'g1jg8m...fvsqf5, Contact · Gnad' }));

    const stranger = 'g1qyfled5ulf6wmu2u4smstn8rlzazanmqt0n8kh';

    await search(stranger);
    await fireEvent.press(screen.getByRole('button', { name: 'g1qyfl...t0n8kh, Account' }));

    expect(navigation.navigate.mock.calls).toEqual([
      ['AccountProfile', { address: 'g1acc-2' }],
      ['AccountProfile', { address: CONTACT_ADDRESS }],
      ['AccountProfile', { address: stranger }],
    ]);
  });

  it('shows the no-result state', async () => {
    await setup();
    await search('zzz');

    expect(await screen.findByText('No results for "zzz"')).toBeTruthy();
  });
  describe('by full token key', () => {
    it('finds a registry token beyond the loaded pages and opens its details with the lookup reused', async () => {
      const findToken = lookupMock(async () => FOO);
      const { navigation, Wrapper } = await setup({ findToken });

      await search(`  ${FOO_KEY} `);
      await fireEvent.press(await screen.findByRole('button', { name: 'Foo Token, FOO · gno.land/r/demo/foo20' }));

      expect(findToken).toHaveBeenCalledTimes(1);
      expect(findToken).toHaveBeenCalledWith(FOO_KEY, NETWORK);
      expect(navigation.navigate).toHaveBeenCalledWith('TokenDetails', { tokenId: FOO_KEY });

      // Token Details resolves the same token from the shared cache and offers Add.
      const { result } = await renderHook(() => useUnlistedToken(ACCOUNT, NETWORK, FOO_KEY, true), { wrapper: Wrapper });

      expect(result.current.token).toEqual(FOO);
      expect(result.current.onAdd).toBeDefined();
      expect(findToken).toHaveBeenCalledTimes(1);
    });

    it('matches the key exactly, keeping its case', async () => {
      const findToken = lookupMock(async tokenId => (tokenId === FOO_KEY ? FOO : null));

      await setup({ findToken });
      await search(FOO_KEY.toLowerCase());

      expect(findToken).toHaveBeenCalledWith(FOO_KEY.toLowerCase(), NETWORK);
      expect(screen.queryByText('Foo Token')).toBeNull();
      // The gnoscan lookup settles first, then the empty state shows.
      expect(await screen.findByText(`No results for "${FOO_KEY.toLowerCase()}"`)).toBeTruthy();
    });

    it('shows the no-result state when the key is not registered or the lookup fails', async () => {
      const findToken = lookupMock(async (tokenId) => {
        if (tokenId === 'gno.land/r/demo/broken.BRK') {
          throw new Error('rpc down');
        }

        return null;
      });

      await setup({ findToken });
      await search(FOO_KEY);

      expect(await screen.findByText(`No results for "${FOO_KEY}"`)).toBeTruthy();
      expect(screen.queryByText('Tokens')).toBeNull();

      await search('gno.land/r/demo/broken.BRK');

      expect(findToken).toHaveBeenCalledWith('gno.land/r/demo/broken.BRK', NETWORK);
      expect(await screen.findByText('No results for "gno.land/r/demo/broken.BRK"')).toBeTruthy();
    });

    it('looks nothing up for text that is not a full key, nor per keystroke', async () => {
      const { findToken } = await setup();

      for (const text of ['gno', 'gno.land', 'gno.land/r/demo/foo20', 'gno.land/r/demo/foo20.', 'foo.FOO']) {
        await search(text);
      }

      expect(findToken).not.toHaveBeenCalled();

      await type('gno.land/r/demo/foo20.F');
      await type('gno.land/r/demo/foo20.FO');
      await type(FOO_KEY);
      await settle();

      expect(findToken.mock.calls).toEqual([[FOO_KEY, NETWORK]]);
    });

    it('does not look keys up on a network that is not Gno', async () => {
      const { findToken } = await setup({ current: { network: COSMOS } });

      await search(FOO_KEY);

      expect(findToken).not.toHaveBeenCalled();
    });

    it('lists a token already in the wallet or the registry once, without a lookup', async () => {
      const owned: ManagedToken = { ...token(NETWORK.id), ...FOO, source: TokenSource.CUSTOM };
      const { findToken } = await setup({ getTokenList: async () => [token(NETWORK.id), owned] });

      await search(FOO_KEY);

      expect(screen.getAllByText('Foo Token')).toHaveLength(1);
      expect(screen.getByRole('button', { name: 'Foo Token, FOO · gno.land/r/demo/foo20' })).toBeTruthy();

      await search(REGISTRY_TOKEN.id);

      expect(screen.getAllByText('Gnome Token')).toHaveLength(1);
      expect(screen.getByRole('button', { name: 'Gnome Token, GNOME · gno.land/r/demo/gnome' })).toBeTruthy();
      expect(findToken).not.toHaveBeenCalled();
    });

    it('drops the looked-up row once the wallet list turns out to hold the token', async () => {
      const list = deferred<ManagedToken[]>();
      const owned: ManagedToken = { ...token(NETWORK.id), ...FOO, source: TokenSource.CUSTOM };

      await setup({ findToken: lookupMock(async () => FOO), getTokenList: () => list.promise });
      await search(FOO_KEY);

      expect(await screen.findByRole('button', { name: 'Foo Token, FOO · gno.land/r/demo/foo20' })).toBeTruthy();

      await act(async () => list.resolve([token(NETWORK.id), owned]));

      await waitFor(() => expect(screen.getByRole('button', { name: 'Foo Token, FOO · gno.land/r/demo/foo20' })).toBeTruthy());
      expect(screen.getAllByText('Foo Token')).toHaveLength(1);
    });

    it('ignores a lookup that resolves after the query moved on', async () => {
      const BAR_KEY = 'gno.land/r/demo/bar.BAR';
      const foo = deferred<Token | null>();
      const bar = deferred<Token | null>();
      const findToken = lookupMock(tokenId => (tokenId === FOO_KEY ? foo.promise : bar.promise));

      await setup({ findToken });
      await search(FOO_KEY);
      await search(BAR_KEY);
      // Both lookups in flight; the older one lands first.
      await act(async () => foo.resolve(FOO));
      await settle();

      expect(screen.queryByText('Foo Token')).toBeNull();
      expect(screen.getByText(`No results for "${BAR_KEY}"`)).toBeTruthy();

      await act(async () => bar.resolve(null));
      await settle();

      expect(screen.queryByText('Foo Token')).toBeNull();

      await search('zzz');

      expect(screen.queryByText('Foo Token')).toBeNull();

      // The late result was kept for its own key.
      await search(FOO_KEY);

      expect(await screen.findByRole('button', { name: 'Foo Token, FOO · gno.land/r/demo/foo20' })).toBeTruthy();
    });

    it('ignores a lookup that resolves after the network changed', async () => {
      const current = { network: NETWORK };
      const pending = deferred<Token | null>();
      const findToken = lookupMock((_tokenId, network) => (network.id === NETWORK.id ? pending.promise : Promise.resolve(null)));

      await setup({ current, findToken });
      await search(FOO_KEY);

      current.network = OTHER;
      await act(async () => useSessionStore.getState().bumpRevision());
      await act(async () => pending.resolve(FOO));
      await settle();

      expect(findToken.mock.calls).toEqual([[FOO_KEY, NETWORK], [FOO_KEY, OTHER]]);
      expect(screen.queryByText('Foo Token')).toBeNull();
      expect(screen.getByText(`No results for "${FOO_KEY}"`)).toBeTruthy();
    });

    it('leaves the wallet and collection sections to their own matching', async () => {
      await setup({ findToken: lookupMock(async () => FOO) });
      await search(FOO_KEY);

      expect(await screen.findByText('Tokens')).toBeTruthy();
      expect(screen.queryByText('Wallets')).toBeNull();
      expect(screen.queryByText('NFT Collections')).toBeNull();
    });
  });
});
