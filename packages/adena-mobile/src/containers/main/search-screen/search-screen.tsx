import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useMemo, useState } from 'react';

import { SearchCollectionView, SearchPage, SearchTokenView, SearchWalletView, TopTokensView } from '../../../components/pages';
import { toErrorMessage } from '../../../core/error-message';
import { useContainer } from '../../../di/container-provider';
import { Token } from '../../../domain/token';
import { useDebouncedValue } from '../../../hooks/use-debounced-value';
import { useNftImages } from '../../../hooks/use-nft-images';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { useNftCollectionLogos, useNftCollectionsQuery } from '../../../queries/nft.queries';
import { useTokenListQuery, useTokenRegistryQuery } from '../../../queries/token.queries';
import { useTopTokens } from '../../../queries/top-tokens.queries';
import { NftService } from '../../../services/nft.service';
import { isValidAddress } from '../../../utils/address';

const SEARCH_DEBOUNCE_MS = 200;
// Shorter fragments match too many saved addresses to be useful.
const MIN_ADDRESS_FRAGMENT = 4;
const TOP_TOKEN_LIMIT = 10;

type Destination = { kind: 'token'; token: Token; inWallet: boolean } | { kind: 'account'; address: string };

interface SearchResult<T> {
  view: T;
  destination: Destination;
}

const includes = (needle: string, ...values: (string | undefined)[]): boolean =>
  values.some(value => value?.toLowerCase().includes(needle));

// Before a query: the network's most traded tokens. While typing: wallet tokens, registry tokens, held collections
// and accounts by address.
export const SearchScreen = ({ navigation }: NativeStackScreenProps<MainStackParamList, 'Search'>): ReactElement => {
  const { accountService, addressBookService, nftService } = useContainer();
  const { account, accounts, network } = useWalletSnapshot();
  const [query, setQuery] = useState('');
  const needle = useDebouncedValue(query.trim().toLowerCase(), SEARCH_DEBOUNCE_MS);
  const tokenList = useTokenListQuery(account, network);
  const registry = useTokenRegistryQuery(network);
  const collectionsQuery = useNftCollectionsQuery(account, network);
  const top = useTopTokens(network, TOP_TOKEN_LIMIT, !needle);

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
  const thumbnails = useNftImages(network, matchedCollections.map(collection => ({
    key: collection.id,
    packagePath: collection.packagePath,
    nftId: collection.thumbnailNftId,
    enabled: collection.supportsTokenUri,
  })));
  const logos = useNftCollectionLogos(network);
  const collections: SearchCollectionView[] = matchedCollections.map(collection => ({
    key: collection.id,
    name: collection.name,
    caption: `${network.chainName} · NFT collection`,
    imageUri: thumbnails[collection.id]?.uri,
    imageLoading: thumbnails[collection.id]?.loading ?? false,
    logoUrl: logos[collection.packagePath],
  }));

  const topTokens: TopTokensView = {
    supported: top.supported,
    loading: top.loading,
    error: top.error ? toErrorMessage(top.error) : undefined,
    items: top.items.map(item => ({
      key: item.key,
      name: item.name,
      symbol: item.symbol,
      localIcon: item.localIcon,
      imageUrl: item.imageUrl,
      caption: item.volumeLabel ?? item.symbol,
      price: item.priceLabel,
      change: item.changeLabel,
      trend: item.trend,
    })),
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
  const handleOpenTopToken = (tokenId: string): void => navigation.navigate('TokenDetails', { tokenId });

  return (
    <SearchPage
      query={query}
      onChangeQuery={setQuery}
      searching={needle.length > 0}
      tokens={tokenResults.map(result => result.view)}
      wallets={walletResults.map(result => result.view)}
      collections={collections}
      topTokens={topTokens}
      onOpenToken={handleOpenToken}
      onOpenWallet={handleOpenWallet}
      onOpenCollection={handleOpenCollection}
      onOpenTopToken={handleOpenTopToken}
      onBack={navigation.goBack}
    />
  );
};
