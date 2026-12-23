import { InfiniteData, useInfiniteQuery, UseInfiniteQueryResult, useQuery, UseQueryResult } from '@tanstack/react-query';

import { useContainer } from '../di/container-provider';
import { Activity, ActivityFilterKind } from '../domain/activity';
import { ExploreNftItem } from '../domain/explore';
import { Network } from '../domain/network';
import { NftCollection, NftItem, Page } from '../domain/nft';
import { Token } from '../domain/token';
import { NO_ID_KEY, queryKeys } from './query-keys';

// Metadata of a token the wallet does not list.
export const useExploreTokenQuery = (network: Network, tokenId: string, enabled: boolean): UseQueryResult<Token | null, Error> => {
  const { exploreService } = useContainer();

  return useQuery({
    queryKey: queryKeys.exploreToken(network.id, tokenId),
    queryFn: () => exploreService.getToken(network, tokenId),
    enabled: enabled && exploreService.isSupported(network),
    staleTime: Infinity,
  });
};

// Gnoscan token search for a typed term; idle while the term is empty or the network has no API.
export const useTokenSearchQuery = (network: Network, keyword: string): UseQueryResult<Token[], Error> => {
  const { exploreService } = useContainer();

  return useQuery({
    queryKey: queryKeys.exploreTokenSearch(network.id, keyword),
    queryFn: () => exploreService.searchTokens(network, keyword),
    enabled: keyword.length > 0 && exploreService.isSupported(network),
    staleTime: 30_000,
    retry: false,
  });
};

// Every item of a collection, with its owner; for collections opened from Search.
export const useCollectionItemsQuery = (network: Network, collection: NftCollection, enabled: boolean): UseInfiniteQueryResult<InfiniteData<Page<ExploreNftItem>, unknown>, Error> => {
  const { exploreService } = useContainer();

  return useInfiniteQuery({
    queryKey: queryKeys.collectionItems(network.id, collection.id),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => exploreService.getCollectionItems(network, collection, pageParam),
    getNextPageParam: page => (page.hasNext ? page.cursor : undefined),
    enabled: enabled && exploreService.isSupported(network),
  });
};

export const useAddressHoldingsQuery = (network: Network, address: string): UseQueryResult<{ tokens: Token[]; balances: Record<string, string> }, Error> => {
  const { tokenService } = useContainer();

  return useQuery({
    queryKey: queryKeys.addressHoldings(network.id, address),
    queryFn: () => tokenService.getHoldingsOf(address, network),
    staleTime: 30_000,
  });
};

export const useAddressNftCollectionsQuery = (network: Network, address: string, enabled = true): UseQueryResult<NftCollection[], Error> => {
  const { nftService } = useContainer();

  return useQuery({
    queryKey: queryKeys.addressNftCollections(network.id, address),
    queryFn: () => nftService.getCollectionsOf(address, network),
    enabled: enabled && nftService.isSupported(network),
    staleTime: 60_000,
  });
};

export const useAddressNftItemsQuery = (network: Network, address: string | undefined, collection: NftCollection): UseInfiniteQueryResult<InfiniteData<Page<NftItem>, unknown>, Error> => {
  const { nftService } = useContainer();

  return useInfiniteQuery({
    queryKey: queryKeys.addressNftItems(network.id, address ?? NO_ID_KEY, collection.id),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => nftService.getItemsOf(address as string, network, collection, pageParam),
    getNextPageParam: page => (page.hasNext ? page.cursor : undefined),
    enabled: Boolean(address),
  });
};

const ALL = { kind: ActivityFilterKind.ALL } as const;

export const useAddressActivitiesQuery = (network: Network, address: string, enabled = true): UseInfiniteQueryResult<InfiniteData<Page<Activity>, unknown>, Error> => {
  const { activityService } = useContainer();

  return useInfiniteQuery({
    queryKey: queryKeys.addressActivities(network.id, address),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => activityService.getActivitiesOf(address, network, ALL, pageParam),
    getNextPageParam: page => (page.hasNext ? page.cursor : undefined),
    enabled: enabled && activityService.isSupported(network),
  });
};
