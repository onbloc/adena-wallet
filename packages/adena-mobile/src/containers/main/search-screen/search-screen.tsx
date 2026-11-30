import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useMemo, useState } from 'react';

import { ExploreSection, ExploreTab, SearchCollectionView, SearchPage, SearchTokenView, SearchWalletView } from '../../../components/pages';
import { toErrorMessage } from '../../../core/error-message';
import { useContainer } from '../../../di/container-provider';
import { ExploreToken } from '../../../domain/explore';
import { Token } from '../../../domain/token';
import { useDebouncedValue } from '../../../hooks/use-debounced-value';
import { useNftImages } from '../../../hooks/use-nft-images';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { formatDeltaPct, formatRelativeTime, formatRisingActivity, formatTransfers } from '../../../presenters/explore.presenter';
import { useExploreNftsQuery, useExploreTokensQuery } from '../../../queries/explore.queries';
import { useNftCollectionLogos, useNftCollectionsQuery } from '../../../queries/nft.queries';
import { useTokenListQuery, useTokenRegistryQuery } from '../../../queries/token.queries';
import { toExploreCollection } from '../../../services/explore.service';
import { NftService } from '../../../services/nft.service';
import { isValidAddress } from '../../../utils/address';

const SEARCH_DEBOUNCE_MS = 200;
// Shorter fragments match too many saved addresses to be useful.
const MIN_ADDRESS_FRAGMENT = 4;

type Destination = { kind: 'token'; token: Token; inWallet: boolean } | { kind: 'account'; address: string };

interface SearchResult<T> {
  view: T;
  destination: Destination;
}

const includes = (needle: string, ...values: (string | undefined)[]): boolean =>
  values.some(value => value?.toLowerCase().includes(needle));

const toSection = <T, V>(query: { isPending: boolean; fetchStatus: string; error: Error | null; data?: T }, pick: (data: T) => V[]): ExploreSection<V> => ({
  items: query.data ? pick(query.data) : [],
  loading: query.isPending && query.fetchStatus !== 'idle',
  error: query.error ? toErrorMessage(query.error) : undefined,
});

// Before a query: the network's token and NFT highlights (gnoscan summaries). While typing: wallet tokens, registry tokens,
// held collections and accounts by address.
export const SearchScreen = ({ navigation }: NativeStackScreenProps<MainStackParamList, 'Search'>): ReactElement => {
  const { accountService, addressBookService, nftService, exploreService } = useContainer();
  const { account, accounts, network } = useWalletSnapshot();
  const [query, setQuery] = useState('');
  const [exploreTab, setExploreTab] = useState<ExploreTab>('tokens');
  const needle = useDebouncedValue(query.trim().toLowerCase(), SEARCH_DEBOUNCE_MS);
  const tokenList = useTokenListQuery(account, network);
  const registry = useTokenRegistryQuery(network);
  const collectionsQuery = useNftCollectionsQuery(account, network);
  const exploreTokens = useExploreTokensQuery(network, !needle && exploreTab === 'tokens');
  const exploreNfts = useExploreNftsQuery(network, !needle && exploreTab === 'nfts');

  const tokenResults: SearchResult<SearchTokenView>[] = useMemo(() => {
    if (!needle || !account) {
      return [];
    }

    const owned = tokenList.data ?? [];
    const registryOnly = (registry.data?.pages ?? []).flatMap(page => page.tokens).filter(token => !owned.some(own => own.id === token.id));

    return [...owned.map(token => ({ token, inWallet: true })), ...registryOnly.map(token => ({ token, inWallet: false }))]
      .filter(({ token }) => includes(needle, token.name, token.symbol))
      .map(({ token, inWallet }) => ({
        view: {
          key: `token:${token.id}`,
          name: token.name,
          symbol: token.symbol,
          localIcon: token.localIcon,
          imageUrl: token.imageUrl,
          caption: [token.symbol, !inWallet && 'Not added'].filter(Boolean).join(' · '),
        },
        destination: { kind: 'token', token, inWallet },
      }));
  }, [account, needle, registry.data, tokenList.data]);

  // Accounts have no on-chain names, so lookup is by address: a full address opens any account,
  // a fragment matches the wallet's own accounts and saved contacts.
  const walletResults: SearchResult<SearchWalletView>[] = useMemo(() => {
    if (!needle) {
      return [];
    }

    const known = [
      ...accounts.map(item => ({ address: accountService.getAddress(item, network), caption: `Your account · ${item.name}` })),
      ...addressBookService.getEntriesFor(network).map(entry => ({ address: entry.address, caption: `Contact · ${entry.name}` })),
    ];
    const captionFor = (address: string): string => known.find(item => item.address === address)?.caption ?? 'Account';
    const matches = isValidAddress(needle, network.addressPrefix)
      ? [needle]
      : needle.length >= MIN_ADDRESS_FRAGMENT ? known.map(item => item.address).filter(address => address.includes(needle)) : [];

    return [...new Set(matches)].map(address => ({
      view: { key: `account:${address}`, address, caption: captionFor(address) },
      destination: { kind: 'account', address },
    }));
  }, [accountService, accounts, addressBookService, needle, network]);

  // Collections hidden on the home grid stay hidden here too.
  const matchedCollections = useMemo(
    () => (needle && account && collectionsQuery.data
      ? NftService.arrange(collectionsQuery.data, nftService.getPreferences(account, network)).filter(collection => includes(needle, collection.name, collection.symbol))
      : []),
    [account, collectionsQuery.data, needle, network, nftService],
  );
  const justMinted = exploreNfts.data?.justMinted ?? [];
  const thumbnails = useNftImages(network, [
    ...matchedCollections.map(collection => ({
      key: collection.id,
      packagePath: collection.packagePath,
      nftId: collection.thumbnailNftId,
      enabled: collection.supportsTokenUri,
    })),
    ...justMinted.map(mint => ({ key: `mint:${mint.collectionId}:${mint.nftId}`, packagePath: mint.packagePath, nftId: mint.nftId, enabled: !needle })),
  ]);
  const logos = useNftCollectionLogos(network);
  const collections: SearchCollectionView[] = matchedCollections.map(collection => ({
    key: collection.id,
    name: collection.name,
    caption: `${network.chainName} · NFT collection`,
    imageUri: thumbnails[collection.id]?.uri,
    imageLoading: thumbnails[collection.id]?.loading ?? false,
    logoUrl: logos[collection.packagePath],
  }));

  const ownTokenIds = useMemo(() => new Set((tokenList.data ?? []).map(token => token.id)), [tokenList.data]);
  const toExploreToken = (token: ExploreToken, caption: string, value?: string): SearchTokenView => ({
    key: token.id,
    name: token.name,
    symbol: token.symbol,
    imageUrl: token.imageUrl,
    caption: [caption, !ownTokenIds.has(token.id) && 'Not added'].filter(Boolean).join(' · '),
    value,
  });

  const explore = {
    supported: exploreService.isSupported(network),
    tab: exploreTab,
    newlyAdded: toSection(exploreTokens, data => data.newlyAdded.map(token => toExploreToken(token, token.symbol, formatRelativeTime(token.createdAt)))),
    mostActive: toSection(exploreTokens, data => data.mostActive.map(token =>
      toExploreToken(token, [token.symbol, formatDeltaPct(token.deltaPct)].filter(Boolean).join(' · '), formatTransfers(token)))),
    justMinted: toSection(exploreNfts, data => data.justMinted.map((mint) => {
      const key = `mint:${mint.collectionId}:${mint.nftId}`;

      return {
        key,
        name: `${mint.collectionName} #${mint.nftId}`,
        caption: mint.packagePath,
        value: formatRelativeTime(mint.mintedAt),
        imageUri: thumbnails[key]?.uri,
        imageLoading: thumbnails[key]?.loading ?? false,
      };
    })),
    rising: toSection(exploreNfts, data => data.rising.map(collection => ({
      key: collection.collectionId,
      name: collection.name,
      caption: formatRisingActivity(collection),
      imageLoading: false,
      logoUrl: logos[collection.packagePath],
    }))),
  };

  const findDestination = (results: SearchResult<{ key: string }>[], key: string): Destination | undefined =>
    results.find(result => result.view.key === key)?.destination;

  const open = (destination: Destination): void => {
    switch (destination.kind) {
      case 'token':
        return navigation.navigate('TokenDetails', { tokenId: destination.token.id });
      case 'account':
        return navigation.navigate('AccountProfile', { address: destination.address });
    }
  };

  const handleOpenToken = (key: string): void => {
    const destination = findDestination(tokenResults, key);

    if (destination) {
      open(destination);
    }
  };

  const handleOpenWallet = (key: string): void => {
    const destination = findDestination(walletResults, key);

    if (destination) {
      open(destination);
    }
  };

  const handleOpenCollection = (key: string): void => {
    const collection = matchedCollections.find(item => item.id === key);

    if (collection) {
      navigation.navigate('NftCollection', { collection });
    }
  };

  // Token details resolve tokens the wallet does not list on their own.
  const handleOpenExploreToken = (tokenId: string): void => navigation.navigate('TokenDetails', { tokenId });

  // A mint opens its NFT; a rising collection opens with every item, as the wallet may hold none.
  const handleOpenExploreCollection = (key: string): void => {
    const mint = justMinted.find(item => key === `mint:${item.collectionId}:${item.nftId}`);

    if (mint) {
      const collection = toExploreCollection(mint.collectionId, mint.packagePath, mint.collectionName);

      navigation.navigate('NftDetail', {
        collection,
        item: { collectionId: mint.collectionId, packagePath: mint.packagePath, nftId: mint.nftId, name: mint.collectionName, symbol: collection.symbol },
        viewOnly: true,
      });

      return;
    }

    const rising = exploreNfts.data?.rising.find(item => item.collectionId === key);

    if (rising) {
      navigation.navigate('NftCollection', { collection: toExploreCollection(rising.collectionId, rising.packagePath, rising.name), allItems: true });
    }
  };

  return (
    <SearchPage
      query={query}
      onChangeQuery={setQuery}
      searching={needle.length > 0}
      tokens={tokenResults.map(result => result.view)}
      wallets={walletResults.map(result => result.view)}
      collections={collections}
      explore={explore}
      onExploreTabChange={setExploreTab}
      onOpenToken={handleOpenToken}
      onOpenWallet={handleOpenWallet}
      onOpenCollection={handleOpenCollection}
      onOpenExploreToken={handleOpenExploreToken}
      onOpenExploreCollection={handleOpenExploreCollection}
      onBack={navigation.goBack}
    />
  );
};
