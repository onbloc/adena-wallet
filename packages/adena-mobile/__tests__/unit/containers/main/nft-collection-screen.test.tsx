import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { NftCollectionScreen } from '../../../../src/containers/main/nft-collection-screen/nft-collection-screen';
import { NftDetailScreen } from '../../../../src/containers/main/nft-detail-screen/nft-detail-screen';
import { NftCollection, NftItem } from '../../../../src/domain/nft';
import { ACCOUNT, createWrapper, NETWORK } from '../../../helpers/query-wrapper';
import { createMockNavigation } from '../../../helpers/render-screen';

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const PKG = 'gno.land/r/gnoswap/gnft';
const COLLECTION: NftCollection = { id: PKG, packagePath: PKG, name: 'GNFT', symbol: 'GNFT', ownedCount: 2, supportsTokenUri: true, supportsMetadata: false };

type Node = { parent: Node | null; props: { refreshControl?: { props: { onRefresh: () => void } } } };

// Walks up from a rendered element to the scroll view that owns the refresh control.
const refreshControlOf = (start: Node): { onRefresh: () => void } => {
  let node: Node | null = start;

  while (node && !node.props.refreshControl) {
    node = node.parent;
  }

  return node!.props.refreshControl!.props;
};

const item = (nftId: string) => ({ collectionId: PKG, packagePath: PKG, nftId, name: 'GNFT', symbol: 'GNFT' });

describe('NftCollectionScreen', () => {
  it('pull-to-refresh refetches the items and only the token URIs that came back empty or failed', async () => {
    const getTokenUri = jest.fn(async (_network: unknown, _pkg: string, id: string) => {
      if (id === '3') {
        throw new Error('rpc down');
      }

      return id === '1' ? null : `https://img/${id}`;
    });
    const getItems = jest.fn(async () => ({ items: [item('1'), item('2'), item('3')], cursor: null, hasNext: false }));
    const { Wrapper } = createWrapper({
      accountService: { getCurrentAccount: () => ACCOUNT, getAccounts: () => [ACCOUNT], getAddress: () => 'g1owner' },
      networkService: { getCurrentNetwork: () => NETWORK, getNetworks: () => [NETWORK] },
      nftService: { isSupported: () => true, getCollectionLogos: async () => ({}), getItems, getTokenUri },
    });
    const Screen = NftCollectionScreen as unknown as React.ComponentType<{ navigation: unknown; route: unknown }>;

    await render(
      <SafeAreaProvider initialMetrics={metrics}>
        <Wrapper><Screen navigation={{ goBack: jest.fn(), navigate: jest.fn() }} route={{ key: 'c', name: 'NftCollection', params: { collection: COLLECTION } }} /></Wrapper>
      </SafeAreaProvider>,
    );

    await waitFor(() => expect(getTokenUri).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.getByRole('button', { name: 'GNFT #3' })).toBeTruthy());
    getTokenUri.mockClear();
    getTokenUri.mockImplementation(async (_network: unknown, _pkg: string, id: string) => `https://img/${id}`);

    await act(async () => {
      refreshControlOf(screen.getByText('Items') as unknown as Node).onRefresh();
    });

    await waitFor(() => expect(getItems).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(getTokenUri.mock.calls.map(call => call[2]).sort()).toEqual(['1', '3']));
  });

  it('opens the tapped NFT when two source collections share a token id', async () => {
    const first: NftItem = { collectionId: `${PKG}.A.1`, packagePath: PKG, nftId: '1', name: 'Alpha', symbol: 'A' };
    const second: NftItem = { collectionId: `${PKG}.B.2`, packagePath: PKG, nftId: '1', name: 'Beta', symbol: 'B' };
    const collection = { ...COLLECTION, id: first.collectionId, collectionIds: [first.collectionId, second.collectionId] };
    const { Wrapper } = createWrapper({
      accountService: { getCurrentAccount: () => ACCOUNT, getAccounts: () => [ACCOUNT], getAddress: () => 'g1owner' },
      networkService: { getCurrentNetwork: () => NETWORK, getNetworks: () => [NETWORK] },
      nftService: { isSupported: () => true, getCollectionLogos: async () => ({}), getItems: async () => ({ items: [first, second], cursor: null, hasNext: false }), getTokenUri: async () => null, getMetadata: async () => null },
    });
    const navigation = createMockNavigation();
    const Screen = NftCollectionScreen as unknown as React.ComponentType<{ navigation: unknown; route: unknown }>;
    const Detail = NftDetailScreen as unknown as React.ComponentType<{ navigation: unknown; route: unknown }>;

    const view = await render(
      <SafeAreaProvider initialMetrics={metrics}>
        <Wrapper><Screen navigation={navigation} route={{ key: 'c', name: 'NftCollection', params: { collection } }} /></Wrapper>
      </SafeAreaProvider>,
    );

    await waitFor(() => expect(screen.getByRole('button', { name: 'Beta #1' })).toBeTruthy());
    await fireEvent.press(screen.getByRole('button', { name: 'Beta #1' }));
    const origin = { networkId: NETWORK.id, accountId: ACCOUNT.id };

    expect(navigation.navigate).toHaveBeenLastCalledWith('NftDetail', { collection, item: second, origin });

    // The detail screen hands the same item to the send flow, which builds the transfer from it.
    await view.rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <Wrapper><Detail navigation={navigation} route={{ key: 'd', name: 'NftDetail', params: navigation.navigate.mock.lastCall[1] }} /></Wrapper>
      </SafeAreaProvider>,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Send' }));
    expect(navigation.navigate).toHaveBeenLastCalledWith('SendNft', { collection, item: second, origin });
  });
});

describe('NftCollectionScreen from Search', () => {
  it('lists every item with its owner and opens it view-only', async () => {
    const getCollectionItems = jest.fn(async () => ({
      items: [{ ...item('9'), ownerAddress: 'g1qyfled5ulf6wmu2u4smstn8rlzazanmqt0n8kh' }],
      cursor: null,
      hasNext: false,
    }));
    const getItems = jest.fn();
    const { Wrapper } = createWrapper({
      accountService: { getCurrentAccount: () => ACCOUNT, getAccounts: () => [ACCOUNT], getAddress: () => 'g1owner' },
      networkService: { getCurrentNetwork: () => NETWORK, getNetworks: () => [NETWORK] },
      nftService: { isSupported: () => true, getCollectionLogos: async () => ({}), getItems, getTokenUri: async () => null },
      exploreService: { isSupported: () => true, getCollectionItems },
    });
    const navigation = { goBack: jest.fn(), navigate: jest.fn() };
    const Screen = NftCollectionScreen as unknown as React.ComponentType<{ navigation: unknown; route: unknown }>;

    await render(
      <SafeAreaProvider initialMetrics={metrics}>
        <Wrapper><Screen navigation={navigation} route={{ key: 'c', name: 'NftCollection', params: { collection: COLLECTION, allItems: true } }} /></Wrapper>
      </SafeAreaProvider>,
    );

    await fireEvent.press(await screen.findByRole('button', { name: 'GNFT #9' }));

    expect(screen.queryByText('Owned')).toBeNull();
    expect(getItems).not.toHaveBeenCalled();
    expect(navigation.navigate).toHaveBeenCalledWith('NftDetail', {
      collection: COLLECTION,
      item: item('9'),
      origin: { networkId: NETWORK.id, accountId: ACCOUNT.id },
      ownerAddress: 'g1qyfled5ulf6wmu2u4smstn8rlzazanmqt0n8kh',
      viewOnly: true,
    });
  });
});

describe('NftCollectionScreen logo', () => {
  it('shows the curated collection logo in the header', async () => {
    const { Wrapper } = createWrapper({
      accountService: { getCurrentAccount: () => ACCOUNT, getAccounts: () => [ACCOUNT], getAddress: () => 'g1owner' },
      networkService: { getCurrentNetwork: () => NETWORK, getNetworks: () => [NETWORK] },
      nftService: {
        isSupported: () => true,
        getCollectionLogos: async () => ({ [PKG]: 'https://resource.test/gnft.png' }),
        getItems: async () => ({ items: [], cursor: null, hasNext: false }),
        getTokenUri: async () => null,
      },
    });
    const Screen = NftCollectionScreen as unknown as React.ComponentType<{ navigation: unknown; route: unknown }>;

    const { container } = await render(
      <SafeAreaProvider initialMetrics={metrics}>
        <Wrapper><Screen navigation={{ goBack: jest.fn(), navigate: jest.fn() }} route={{ key: 'c', name: 'NftCollection', params: { collection: COLLECTION } }} /></Wrapper>
      </SafeAreaProvider>,
    );

    await waitFor(() => expect(container.queryAll(node => node.type === 'Image' && (node.props.source as { uri?: string })?.uri === 'https://resource.test/gnft.png')).toHaveLength(1));
  });

  it('stars and unstars the collection from the star next to its name', async () => {
    const { Wrapper } = createWrapper({
      accountService: { getCurrentAccount: () => ACCOUNT, getAccounts: () => [ACCOUNT], getAddress: () => 'g1owner' },
      networkService: { getCurrentNetwork: () => NETWORK, getNetworks: () => [NETWORK] },
      nftService: {
        isSupported: () => true,
        getCollectionLogos: async () => ({}),
        getItems: async () => ({ items: [], cursor: null, hasNext: false }),
        getTokenUri: async () => null,
      },
    });
    const Screen = NftCollectionScreen as unknown as React.ComponentType<{ navigation: unknown; route: unknown }>;

    await render(
      <SafeAreaProvider initialMetrics={metrics}>
        <Wrapper><Screen navigation={{ goBack: jest.fn(), navigate: jest.fn() }} route={{ key: 'c', name: 'NftCollection', params: { collection: COLLECTION } }} /></Wrapper>
      </SafeAreaProvider>,
    );

    await fireEvent.press(screen.getByRole('button', { name: 'Add to favorites' }));
    expect(screen.getByRole('button', { name: 'Remove from favorites' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Remove from favorites' }));
    expect(screen.getByRole('button', { name: 'Add to favorites' })).toBeTruthy();
  });
});
