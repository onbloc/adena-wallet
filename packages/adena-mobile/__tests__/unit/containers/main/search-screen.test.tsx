import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SearchScreen } from '../../../../src/containers/main/search-screen';
import { Account } from '../../../../src/domain/account';
import { ChainFamily, Network } from '../../../../src/domain/network';
import { NftCollection } from '../../../../src/domain/nft';
import { ManagedToken, Token, TokenSource, TokenType } from '../../../../src/domain/token';
import { useUnlistedToken } from '../../../../src/hooks/use-unlisted-token';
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

type SearchRegistry = (network: Network, offset: number, limit: number) => Promise<{ tokens: Token[]; total: number }>;

const lookupMock = (impl: (tokenId: string, network: Network) => Promise<Token | null> = async () => null) => jest.fn(impl);

const setup = async ({
  current = { network: NETWORK },
  findToken = lookupMock(),
  getTokenList = async (): Promise<ManagedToken[]> => [token(NETWORK.id)],
  searchRegistry = (async () => ({ tokens: [REGISTRY_TOKEN, token(NETWORK.id)], total: 2 })) as SearchRegistry,
}: {
  current?: { network: Network };
  findToken?: ReturnType<typeof lookupMock>;
  getTokenList?: () => Promise<ManagedToken[]>;
  searchRegistry?: SearchRegistry;
} = {}) => {
  const selectNetwork = jest.fn();
  const getCachedTokenList = jest.fn((_account: Account, network: Network) => [token(network.id)]);
  const { Wrapper } = createWrapper({
    accountService: { getCurrentAccount: () => ACCOUNT, getAccounts: () => [ACCOUNT, SAVINGS], getAddress: (account: Account) => `g1${account.id}` },
    networkService: { getCurrentNetwork: () => current.network, getNetworks: () => [NETWORK, OTHER, CUSTOM], selectNetwork },
    tokenService: {
      getTokenList,
      getCachedTokenList,
      searchRegistry,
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
    swapService: { isSupported: () => true, getTokens: async () => [GNS, SWAP_GNOT] },
    priceService: {
      isSupported: () => true,
      getPrices: async () => ({ [`ugnot:${NETWORK.id}`]: { tokenId: 'ugnot', networkId: NETWORK.id, usd: 1.24, change24h: 0.83 } }),
    },
  });
  const navigation = { goBack: jest.fn(), navigate: jest.fn() };
  const Screen = SearchScreen as unknown as React.ComponentType<{ navigation: unknown; route: unknown }>;

  await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <Wrapper><Screen navigation={navigation} route={{ key: 'Search', name: 'Search' }} /></Wrapper>
    </SafeAreaProvider>,
  );

  return { navigation, selectNetwork, getCachedTokenList, findToken, Wrapper };
};

const type = (value: string): Promise<void> => fireEvent.changeText(screen.getByLabelText('Search tokens, NFTs, and wallets'), value);

const settle = (): Promise<void> => act(() => new Promise<void>((done) => {
  setTimeout(done, 250);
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

  it('searches only the current network', async () => {
    const { getCachedTokenList } = await setup();

    await search('gno');

    expect(screen.getByRole('button', { name: 'Gno.land, GNOT' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Gnome Token, GNOME · Not added' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Gno.land, GNOT · Gno.land Other' })).toBeNull();
    expect(getCachedTokenList).not.toHaveBeenCalled();
  });

  it('opens tokens, wallets and collections', async () => {
    const { navigation } = await setup();

    await search('gn');
    await fireEvent.press(screen.getByRole('button', { name: 'Gno.land, GNOT' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Gnome Token, GNOME · Not added' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Gnome Punks, Gno.land · NFT collection' }));

    expect(screen.queryByText('Gnome Hidden')).toBeNull();
    expect(navigation.navigate.mock.calls).toEqual([
      ['TokenDetails', { tokenId: 'ugnot' }],
      ['TokenDetails', { tokenId: REGISTRY_TOKEN.id }],
      ['NftCollection', { collection: COLLECTION }],
    ]);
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

    expect(screen.getByText('No results for "zzz"')).toBeTruthy();
  });
  describe('by full token key', () => {
    it('finds a registry token beyond the loaded pages and opens its details with the lookup reused', async () => {
      const findToken = lookupMock(async () => FOO);
      const { navigation, Wrapper } = await setup({ findToken });

      await search(`  ${FOO_KEY} `);
      await fireEvent.press(await screen.findByRole('button', { name: 'Foo Token, FOO · Not added' }));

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
      expect(screen.getByText(`No results for "${FOO_KEY.toLowerCase()}"`)).toBeTruthy();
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

      expect(screen.getByText(`No results for "${FOO_KEY}"`)).toBeTruthy();
      expect(screen.queryByText('Tokens')).toBeNull();

      await search('gno.land/r/demo/broken.BRK');

      expect(findToken).toHaveBeenCalledWith('gno.land/r/demo/broken.BRK', NETWORK);
      expect(screen.getByText('No results for "gno.land/r/demo/broken.BRK"')).toBeTruthy();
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
      expect(screen.getByRole('button', { name: 'Foo Token, FOO' })).toBeTruthy();

      await search(REGISTRY_TOKEN.id);

      expect(screen.getAllByText('Gnome Token')).toHaveLength(1);
      expect(screen.getByRole('button', { name: 'Gnome Token, GNOME · Not added' })).toBeTruthy();
      expect(findToken).not.toHaveBeenCalled();
    });

    it('drops the looked-up row once the wallet list turns out to hold the token', async () => {
      const list = deferred<ManagedToken[]>();
      const owned: ManagedToken = { ...token(NETWORK.id), ...FOO, source: TokenSource.CUSTOM };

      await setup({ findToken: lookupMock(async () => FOO), getTokenList: () => list.promise });
      await search(FOO_KEY);

      expect(await screen.findByRole('button', { name: 'Foo Token, FOO · Not added' })).toBeTruthy();

      await act(async () => list.resolve([token(NETWORK.id), owned]));

      await waitFor(() => expect(screen.getByRole('button', { name: 'Foo Token, FOO' })).toBeTruthy());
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

      expect(await screen.findByRole('button', { name: 'Foo Token, FOO · Not added' })).toBeTruthy();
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
  describe('across the whole registry', () => {
    const PAGE = 50;
    const filler = (networkId: string, index: number): Token => ({ ...REGISTRY_TOKEN, networkId, id: `gno.land/r/demo/f${index}.F${index}`, name: `Filler ${index}`, symbol: `F${index}` });
    // The 51st registered token, on the second registry page.
    const ZETA: Token = { ...REGISTRY_TOKEN, id: 'gno.land/r/demo/zeta.ZETA', name: 'Zeta Token', symbol: 'ZETA' };
    const ZETA_ROW = { name: 'Zeta Token, ZETA · Not added' };

    // `pages` maps an offset to its page; any other offset returns fillers.
    const registryOf = (total: number, pages: Record<number, () => Promise<Token[]>> = {}, networkId = NETWORK.id) =>
      jest.fn(async (_network: Network, offset: number, limit: number) => {
        const tokens = pages[offset]
          ? await pages[offset]()
          : Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, index) => filler(networkId, offset + index));

        return { tokens, total };
      });

    it('finds a token past the first page on a fresh search', async () => {
      const searchRegistry = registryOf(PAGE + 1, { [PAGE]: async () => [ZETA] });

      await setup({ searchRegistry });
      await search('zeta');

      expect(await screen.findByRole('button', ZETA_ROW)).toBeTruthy();
      expect(searchRegistry.mock.calls).toEqual([[NETWORK, 0, PAGE], [NETWORK, PAGE, PAGE]]);
    });

    it('loads only the first page until there is a name query, and none more for a full key', async () => {
      const searchRegistry = registryOf(PAGE * 3);

      await setup({ searchRegistry, findToken: lookupMock(async () => null) });
      await settle();
      await search(FOO_KEY);

      expect(searchRegistry).toHaveBeenCalledTimes(1);

      await search('zeta');
      await waitFor(() => expect(searchRegistry).toHaveBeenCalledTimes(3));
    });

    it('shows loading instead of no results while the remaining pages load', async () => {
      const second = deferred<Token[]>();

      await setup({ searchRegistry: registryOf(PAGE + 1, { [PAGE]: () => second.promise }) });
      await search('zeta');

      expect(screen.queryByText('No results for "zeta"')).toBeNull();
      expect(screen.getByLabelText('Searching tokens')).toBeTruthy();

      await act(async () => second.resolve([ZETA]));

      expect(await screen.findByRole('button', ZETA_ROW)).toBeTruthy();
      expect(screen.queryByLabelText('Searching tokens')).toBeNull();
    });

    it('settles on no results once every page is loaded', async () => {
      await setup({ searchRegistry: registryOf(PAGE + 1) });
      await search('zeta');

      expect(await screen.findByText('No results for "zeta"')).toBeTruthy();
      expect(screen.queryByLabelText('Searching tokens')).toBeNull();
    });

    it('reports a failed page instead of claiming no results', async () => {
      const searchRegistry = registryOf(PAGE * 3, { [PAGE]: async () => Promise.reject(new Error('rpc down')) });

      await setup({ searchRegistry });
      await search('zeta');

      expect(await screen.findByText('Unable to search all tokens')).toBeTruthy();
      expect(screen.queryByText('No results for "zeta"')).toBeNull();
      expect(screen.queryByLabelText('Searching tokens')).toBeNull();
      // No retry loop on the failed page.
      await settle();
      expect(searchRegistry).toHaveBeenCalledTimes(2);
    });

    it('loads one page at a time and stops when the query is cleared', async () => {
      let inFlight = 0;
      let peak = 0;
      const gates: (() => void)[] = [];
      const searchRegistry = jest.fn(async (_network: Network, offset: number) => {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise<void>((done) => {
          gates.push(done);
        });
        inFlight--;

        return { tokens: Array.from({ length: PAGE }, (_, index) => filler(NETWORK.id, offset + index)), total: PAGE * 10 };
      });

      await setup({ searchRegistry });
      await act(async () => gates.shift()?.());
      await search('zeta');
      await act(async () => gates.shift()?.());
      await settle();
      await search('');
      await act(async () => gates.shift()?.());
      await settle();

      expect(peak).toBe(1);
      expect(searchRegistry).toHaveBeenCalledTimes(3);
    });

    it('caps how many pages a search loads', async () => {
      const searchRegistry = registryOf(PAGE * 1000);

      await setup({ searchRegistry });
      await search('zeta');

      expect(await screen.findByText('No results for "zeta"', {}, { timeout: 3000 })).toBeTruthy();
      expect(searchRegistry).toHaveBeenCalledTimes(20);
    });

    it('does not show a page that lands after the network changed', async () => {
      const current = { network: NETWORK };
      const second = deferred<Token[]>();
      const main = registryOf(PAGE + 1, { [PAGE]: () => second.promise });
      const other = registryOf(1, {}, OTHER.id);
      const searchRegistry = jest.fn((network: Network, offset: number, limit: number) =>
        (network.id === NETWORK.id ? main : other)(network, offset, limit));

      await setup({ current, searchRegistry });
      await search('zeta');

      current.network = OTHER;
      await act(async () => useSessionStore.getState().bumpRevision());
      await act(async () => second.resolve([ZETA]));
      await settle();

      expect(screen.queryByText('Zeta Token')).toBeNull();
      expect(screen.getByText('No results for "zeta"')).toBeTruthy();
      expect(other.mock.calls).toEqual([[OTHER, 0, PAGE]]);
    });
  });
});
