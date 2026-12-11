import { InfiniteData, useInfiniteQuery, UseInfiniteQueryResult, useQuery, UseQueryResult } from '@tanstack/react-query';

import { useContainer } from '../di/container-provider';
import { Activity, ActivityFilterKind } from '../domain/activity';
import { ExploreNftHighlights, ExploreNftItem, ExploreTokenHighlights } from '../domain/explore';
import { Network } from '../domain/network';
import { NftCollection, NftItem, Page } from '../domain/nft';
import { Token } from '../domain/token';
import { NO_ID_KEY, queryKeys } from './query-keys';

const EXPLORE_STALE_MS = 60_000;

export const useExploreTokensQuery = (network: Network, enabled = true): UseQueryResult<ExploreTokenHighlights, Error> => {
  const { exploreService } = useContainer();

  return useQuery({
    queryKey: queryKeys.exploreTokens(network.id),
    queryFn: () => exploreService.getTokenHighlights(network),
    enabled: enabled && exploreService.isSupported(network),
    staleTime: EXPLORE_STALE_MS,
  });
};

export const useExploreNftsQuery = (network: Network, enabled = true): UseQueryResult<ExploreNftHighlights, Error> => {
  const { exploreService } = useContainer();

  return useQuery({
    queryKey: queryKeys.exploreNfts(network.id),
    queryFn: () => exploreService.getNftHighlights(network),
    enabled: enabled && exploreService.isSupported(network),
    staleTime: EXPLORE_STALE_MS,
  });
};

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
