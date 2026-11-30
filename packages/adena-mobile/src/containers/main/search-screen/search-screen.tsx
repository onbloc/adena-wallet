import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useMemo, useState } from 'react';

import { SearchCollectionView, SearchPage, SearchTokenView, SearchWalletView } from '../../../components/pages';
import { useContainer } from '../../../di/container-provider';
import { Token } from '../../../domain/token';
import { useDebouncedValue } from '../../../hooks/use-debounced-value';
import { useNftImages } from '../../../hooks/use-nft-images';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { toAvatarColor } from '../../../presenters/account.presenter';
import { useNftCollectionsQuery } from '../../../queries/nft.queries';
import { useTokenListQuery, useTokenRegistryQuery } from '../../../queries/token.queries';
import { NftService } from '../../../services/nft.service';

const SEARCH_DEBOUNCE_MS = 200;

type Destination = { kind: 'token'; token: Token; inWallet: boolean }
  | { kind: 'account'; accountId: string }
  | { kind: 'contact'; address: string };

interface SearchResult<T> {
  view: T;
  destination: Destination;
}

const includes = (needle: string, ...values: (string | undefined)[]): boolean =>
  values.some(value => value?.toLowerCase().includes(needle));

// Searches the current network's data the wallet already loads (token list, registry, collections) plus local accounts and contacts.
export const SearchScreen = ({ navigation }: NativeStackScreenProps<MainStackParamList, 'Search'>): ReactElement => {
  const { accountService, accountPhotoService, addressBookService, nftService } = useContainer();
  const { account, accounts, network } = useWalletSnapshot();
  const [query, setQuery] = useState('');
  const needle = useDebouncedValue(query.trim().toLowerCase(), SEARCH_DEBOUNCE_MS);
  const tokenList = useTokenListQuery(account, network);
  const registry = useTokenRegistryQuery(network);
  const collectionsQuery = useNftCollectionsQuery(account, network);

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

  const walletResults: SearchResult<SearchWalletView>[] = useMemo(() => {
    if (!needle) {
      return [];
    }

    const own = accounts
      .map(item => ({ item, address: accountService.getAddress(item, network) }))
      .filter(({ item, address }) => includes(needle, item.name, address))
      .map(({ item, address }): SearchResult<SearchWalletView> => ({
        view: { key: `account:${item.id}`, name: item.name, address, avatarColor: toAvatarColor(item), avatarPhoto: accountPhotoService.get(item.id) },
        destination: { kind: 'account', accountId: item.id },
      }));
    const contacts = addressBookService.getEntriesFor(network)
      .filter(entry => includes(needle, entry.name, entry.address))
      .map((entry): SearchResult<SearchWalletView> => ({
        view: { key: `contact:${entry.id}`, name: entry.name, address: entry.address },
        destination: { kind: 'contact', address: entry.address },
      }));

    return [...own, ...contacts];
  }, [accountPhotoService, accountService, accounts, addressBookService, needle, network]);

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
  const collections: SearchCollectionView[] = matchedCollections.map(collection => ({
    key: collection.id,
    name: collection.name,
    caption: `${network.chainName} · NFT collection`,
    imageUri: thumbnails[collection.id]?.uri,
    imageLoading: thumbnails[collection.id]?.loading ?? false,
  }));

  const findDestination = (results: SearchResult<{ key: string }>[], key: string): Destination | undefined =>
    results.find(result => result.view.key === key)?.destination;

  const open = (destination: Destination): void => {
    switch (destination.kind) {
      case 'token':
        return destination.inWallet
          ? navigation.navigate('TokenDetails', { tokenId: destination.token.id })
          : navigation.navigate('AddToken', { query: destination.token.id });
      case 'account':
        return navigation.navigate('AccountSettings', { accountId: destination.accountId });
      case 'contact':
        return navigation.navigate('SendRecipient', { scannedAddress: destination.address });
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

  return (
    <SearchPage
      query={query}
      onChangeQuery={setQuery}
      searching={needle.length > 0}
      tokens={tokenResults.map(result => result.view)}
      wallets={walletResults.map(result => result.view)}
      collections={collections}
      onOpenToken={handleOpenToken}
      onOpenWallet={handleOpenWallet}
      onOpenCollection={handleOpenCollection}
      onBack={navigation.goBack}
    />
  );
};
