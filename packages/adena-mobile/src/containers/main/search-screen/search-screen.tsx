import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQueries, useQuery } from '@tanstack/react-query';
import React, { ReactElement, useMemo, useState } from 'react';

import { FavoriteTokenView, SearchCollectionView, SearchPage, SearchTokenView, SearchWalletView, TopTokensView } from '../../../components/pages';
import { toErrorMessage } from '../../../core/error-message';
import { useContainer } from '../../../di/container-provider';
import { ChainFamily } from '../../../domain/network';
import { Token, tokenPriceKey } from '../../../domain/token';
import { useDebouncedValue } from '../../../hooks/use-debounced-value';
import { useFavorites } from '../../../hooks/use-favorites';
import { useNftImages } from '../../../hooks/use-nft-images';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { useTokenSearchQuery } from '../../../queries/explore.queries';
import { useNftCollectionLogos, useNftCollectionsQuery } from '../../../queries/nft.queries';
import { queryKeys } from '../../../queries/query-keys';
import { useTokenListQuery, useTokenPricesQuery, useTokenRegistryQuery } from '../../../queries/token.queries';
import { useTopTokens } from '../../../queries/top-tokens.queries';
import { looksLikeTokenKey, parseRegistryKey } from '../../../repositories/chain/gno/gno-token-key';
import { looksLikeUsername } from '../../../services/account.service';
import { NftService } from '../../../services/nft.service';
import { formatPackagePath, isValidAddress } from '../../../utils/address';
import { changeTrend, formatTokenChange, formatTokenPriceUSD } from '../../../utils/price';

const SEARCH_DEBOUNCE_MS = 200;
// Username lookups hit the chain, so they wait for a longer pause in typing (as the view-only flow does).
const USERNAME_DEBOUNCE_MS = 400;
const REALM_PATH_LENGTH = 24;
// Shorter fragments match too many saved addresses to be useful.
const MIN_ADDRESS_FRAGMENT = 4;
const TOP_TOKEN_LIMIT = 10;

type Destination = { kind: 'token'; token: Token; inWallet: boolean } | { kind: 'account'; address: string };

interface SearchResult<T> {
  view: T;
  destination: Destination;
}

// The token's realm, shortened for a one-line caption.
const realmPathOf = (token: Token): string => formatPackagePath(token.pkgPath ?? parseRegistryKey(token.id)?.pkgPath ?? token.id, REALM_PATH_LENGTH);

const includes = (needle: string, ...values: (string | undefined)[]): boolean =>
  values.some(value => value?.toLowerCase().includes(needle));

// Before a query: the network's most traded tokens. While typing: wallet tokens, registry tokens, held collections,
// accounts by address and a gno.land username. A full Gno token key also finds registry tokens beyond the loaded pages.
export const SearchScreen = ({ navigation }: NativeStackScreenProps<MainStackParamList, 'Search'>): ReactElement => {
  const { accountService, addressBookService, chainRegistry, exploreService, nftService } = useContainer();
  const { account, accounts, network } = useWalletSnapshot();
  const [query, setQuery] = useState('');
  const term = useDebouncedValue(query.trim(), SEARCH_DEBOUNCE_MS);
  const usernameTerm = useDebouncedValue(query.trim(), USERNAME_DEBOUNCE_MS);
  // Same r/sys/users lookup as adding a view-only wallet; each term has its own query, so a late answer for an
  // earlier term never lands on the current one. A failed lookup shows nothing.
  const usernameQuery = useQuery({
    queryKey: queryKeys.username(network.id, usernameTerm),
    queryFn: () => accountService.resolveUsername(usernameTerm, network),
    enabled: network.family === ChainFamily.GNO && looksLikeUsername(usernameTerm),
    retry: false,
    staleTime: 30_000,
  });
  // Compared with the live input, so an edit drops the previous user at once instead of after the debounce.
  const current = query.trim();
  const resolvingUser = network.family === ChainFamily.GNO && looksLikeUsername(current) && (usernameTerm !== current || usernameQuery.isFetching);
  const resolvedUser = usernameTerm === current && looksLikeUsername(current) && usernameQuery.data?.username ? usernameQuery.data : undefined;
  const needle = term.toLowerCase();
  const tokenList = useTokenListQuery(account, network);
  const registry = useTokenRegistryQuery(network);
  const tokenKey = network.family === ChainFamily.GNO && looksLikeTokenKey(term) ? term : '';
  const owned = useMemo(() => tokenList.data ?? [], [tokenList.data]);
  const registryTokens = useMemo(() => (registry.data?.pages ?? []).flatMap(page => page.tokens), [registry.data]);
  const listed = [...owned, ...registryTokens].some(token => token.id === tokenKey);
  // Same query as Token Details, so opening the result reuses it.
  const lookup = useQuery({
    queryKey: queryKeys.tokenLookup(network.id, tokenKey),
    queryFn: () => chainRegistry.assets(network).findToken(tokenKey, network),
    enabled: Boolean(tokenKey && account) && !listed,
  });
  const lookedUp = lookup.data && lookup.data.id === tokenKey && lookup.data.networkId === network.id ? lookup.data : undefined;
  const collectionsQuery = useNftCollectionsQuery(account, network);
  const top = useTopTokens(network, TOP_TOKEN_LIMIT, !needle);
  // Gnoscan finds tokens beyond the registry pages loaded so far.
  const gnoscanTokens = useTokenSearchQuery(network, needle);
  const favorites = useFavorites(network.id);
  const knownTokens = useMemo(() => [...owned, ...registryTokens], [owned, registryTokens]);
  // Starred tokens the wallet and registry pages do not hold are fetched one by one from the API.
  const missingFavoriteIds = favorites.tokens.filter(id => !knownTokens.some(token => token.id === id));
  const fetchedFavorites = useQueries({
    queries: missingFavoriteIds.map(id => ({
      queryKey: queryKeys.exploreToken(network.id, id),
      queryFn: () => exploreService.getToken(network, id),
      enabled: exploreService.isSupported(network),
      staleTime: Infinity,
    })),
  });
  const favoriteTokens = favorites.tokens
    .map(id => knownTokens.find(token => token.id === id) ?? fetchedFavorites[missingFavoriteIds.indexOf(id)]?.data ?? undefined)
    .filter((token): token is Token => Boolean(token));
  const favoritePrices = useTokenPricesQuery(network, favoriteTokens);

  const tokenResults: SearchResult<SearchTokenView>[] = useMemo(() => {
    if (!needle || !account) {
      return [];
    }

    // A cached lookup can outlive the moment its token shows up in the lists.
    const unseen = lookedUp && !registryTokens.some(token => token.id === lookedUp.id) ? [lookedUp] : [];
    const notOwned = [...registryTokens, ...unseen].filter(token => !owned.some(own => own.id === token.id));

    const local = [...owned.map(token => ({ token, inWallet: true })), ...notOwned.map(token => ({ token, inWallet: false }))]
      .filter(({ token }) => includes(needle, token.name, token.symbol) || token.id === tokenKey);
    // Gnoscan matches the name, symbol and realm path on the server, so its hits are not filtered again.
    const remote = (gnoscanTokens.data ?? [])
      .filter(token => !local.some(entry => entry.token.id === token.id))
      .map(token => ({ token, inWallet: false }));

    return [...local, ...remote]
      .map(({ token, inWallet }) => ({
        view: {
          key: `token:${token.id}`,
          name: token.name,
          symbol: token.symbol,
          localIcon: token.localIcon,
          imageUrl: token.imageUrl,
          caption: token.isNative ? token.symbol : `${token.symbol} · ${realmPathOf(token)}`,
        },
        destination: { kind: 'token', token, inWallet },
      }));
  }, [account, gnoscanTokens.data, lookedUp, needle, owned, registryTokens, tokenKey]);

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
    const user: SearchResult<SearchWalletView>[] = resolvedUser?.username
      ? [{
          view: { key: `user:${resolvedUser.username}`, address: resolvedUser.address, caption: '', username: resolvedUser.username },
          destination: { kind: 'account', address: resolvedUser.address },
        }]
      : [];

    return [...user, ...[...new Set(matches)].map(address => ({
      view: { key: `account:${address}`, address, caption: captionFor(address) },
      destination: { kind: 'account', address } as const,
    }))];
  }, [accountService, accounts, addressBookService, needle, network, resolvedUser]);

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

  const favoriteTokenViews: FavoriteTokenView[] = favoriteTokens.map((token) => {
    const price = favoritePrices.data?.[tokenPriceKey(token.id, network.id)];

    return {
      key: token.id,
      symbol: token.symbol,
      price: price ? formatTokenPriceUSD(price.usd) : undefined,
      change: price?.change24h == null ? undefined : formatTokenChange(price.change24h),
      trend: changeTrend(price?.change24h ?? null),
    };
  });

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
      resolving={resolvingUser || gnoscanTokens.isFetching}
      tokens={tokenResults.map(result => result.view)}
      wallets={walletResults.map(result => result.view)}
      collections={collections}
      topTokens={topTokens}
      favoriteTokens={favoriteTokenViews}
      onOpenFavoriteToken={handleOpenTopToken}
      onOpenToken={handleOpenToken}
      onOpenWallet={handleOpenWallet}
      onOpenCollection={handleOpenCollection}
      onOpenTopToken={handleOpenTopToken}
      onBack={navigation.goBack}
    />
  );
};
