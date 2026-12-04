import { act, fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SearchScreen } from '../../../../src/containers/main/search-screen';
import { Account } from '../../../../src/domain/account';
import { Network } from '../../../../src/domain/network';
import { NftCollection } from '../../../../src/domain/nft';
import { ManagedToken, Token, TokenSource, TokenType } from '../../../../src/domain/token';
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

// Three days before now, so the relative label does not depend on the clock.
const EXPLORE_TOKEN = { id: 'gno.land/r/demo/foo.FOO', packagePath: 'gno.land/r/demo/foo', name: 'Foo', symbol: 'FOO', createdAt: new Date(Date.now() - 3 * 86_400_000 - 60_000).toISOString() };
const MINT = { collectionId: 'gno.land/r/gnoswap/gnft.GNFT.0000000', packagePath: 'gno.land/r/gnoswap/gnft', collectionName: 'GNOSWAP NFT', nftId: '7', mintedAt: '2026-11-29T08:58:52Z' };

const RISING = { collectionId: MINT.collectionId, packagePath: MINT.packagePath, name: 'GNOSWAP NFT', mints24h: 1, newHolders24h: 0, transfers24h: 2 };
const RISING_COLLECTION = {
  id: MINT.collectionId,
  packagePath: MINT.packagePath,
  name: 'GNOSWAP NFT',
  symbol: 'GNFT',
  ownedCount: 0,
  supportsTokenUri: true,
  supportsMetadata: true,
};

const setup = async () => {
  const selectNetwork = jest.fn();
  const getCachedTokenList = jest.fn((_account: Account, network: Network) => [token(network.id)]);
  const { Wrapper } = createWrapper({
    accountService: { getCurrentAccount: () => ACCOUNT, getAccounts: () => [ACCOUNT, SAVINGS], getAddress: (account: Account) => `g1${account.id}` },
    networkService: { getCurrentNetwork: () => NETWORK, getNetworks: () => [NETWORK, OTHER, CUSTOM], selectNetwork },
    tokenService: {
      getTokenList: async () => [token(NETWORK.id)],
      getCachedTokenList,
      searchRegistry: async () => ({ tokens: [REGISTRY_TOKEN, token(NETWORK.id)], total: 2 }),
    },
    addressBookService: {
      getEntries: () => [{ id: 'c1', name: 'Gnad', address: CONTACT_ADDRESS, createdAt: 0 }],
      getEntriesFor: () => [{ id: 'c1', name: 'Gnad', address: CONTACT_ADDRESS, createdAt: 0 }],
    },
    chainRegistry: { forNetwork: () => ({ isValidAddress: () => true }) },
    nftService: {
      isSupported: () => true,
      getCollections: async () => [COLLECTION, HIDDEN],
      getPreferences: () => ({ hidden: [HIDDEN.packagePath], pinned: [] }),
      getTokenUri: async () => null,
    },
    exploreService: {
      isSupported: () => true,
      getTokenHighlights: async () => ({ newlyAdded: [EXPLORE_TOKEN], mostActive: [{ ...EXPLORE_TOKEN, id: 'ugnot', name: 'Gno.land', symbol: 'GNOT', transfers24h: 3, deltaPct: null }] }),
      getNftHighlights: async () => ({ justMinted: [MINT], rising: [RISING] }),
    },
  });
  const navigation = { goBack: jest.fn(), navigate: jest.fn() };
  const Screen = SearchScreen as unknown as React.ComponentType<{ navigation: unknown; route: unknown }>;

  await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <Wrapper><Screen navigation={navigation} route={{ key: 'Search', name: 'Search' }} /></Wrapper>
    </SafeAreaProvider>,
  );

  return { navigation, selectNetwork, getCachedTokenList };
};

const search = async (value: string): Promise<void> => {
  await fireEvent.changeText(screen.getByLabelText('Tokens, collections or address'), value);
  // Debounce plus the query cache settling.
  await act(() => new Promise<void>((done) => {
    setTimeout(done, 250);
  }));
};

describe('SearchScreen', () => {
  afterEach(() => act(() => new Promise<void>((done) => {
    setTimeout(done, 0);
  })));

  it('starts with the network highlights', async () => {
    const { navigation } = await setup();

    expect(await screen.findByText('Foo')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Gno.land, GNOT · New, 3 transfers' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Foo, FOO · Not added, 3d ago' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Gno.land, GNOT · New, 3 transfers' }));
    await fireEvent.press(screen.getByRole('tab', { name: 'NFTs' }));

    expect(await screen.findByText('GNOSWAP NFT #7')).toBeTruthy();
    await fireEvent.press(screen.getByText('GNOSWAP NFT #7'));
    await fireEvent.press(screen.getByText('GNOSWAP NFT'));

    const collection = { ...RISING_COLLECTION };

    expect(navigation.navigate.mock.calls).toEqual([
      ['TokenDetails', { tokenId: EXPLORE_TOKEN.id }],
      ['TokenDetails', { tokenId: 'ugnot' }],
      ['NftDetail', {
        collection,
        item: { collectionId: MINT.collectionId, packagePath: MINT.packagePath, nftId: '7', name: 'GNOSWAP NFT', symbol: 'GNFT' },
        viewOnly: true,
      }],
      ['NftCollection', { collection, allItems: true }],
    ]);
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
    expect(screen.queryByText('Accounts')).toBeNull();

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
});
