import { useQueries } from '@tanstack/react-query';
import { useMemo } from 'react';

import { NftCardView } from '../components/view-models';
import { useContainer } from '../di/container-provider';
import { AiNftRef } from '../domain/ai';
import { Network } from '../domain/network';
import { NftCollection, NftItem, nftItemKey } from '../domain/nft';
import { queryKeys } from '../queries/query-keys';
import { useNftImages } from './use-nft-images';

// NFTs of one lookup and the address they belong to.
export interface ChatNftSet {
  address: string;
  items: AiNftRef[];
  // Some of the account's NFTs are not listed.
  partial?: boolean;
}

export interface ChatNftViews {
  cards: NftCardView[];
  more: number;
}

// Each shown card looks up its token URI over RPC, so a long list is cut.
export const MAX_SHOWN_NFTS = 12;

const COLLECTIONS_STALE_MS = 60_000;

const lastSegment = (packagePath: string): string => packagePath.split('/').at(-1) ?? packagePath;

// Draws the NFTs an assistant lookup returned with the app's own NFT data: the lookup only knows ids, so
// collection names come from the collections of that address and artwork from each token's URI.
export const useChatNfts = (
  network: Network,
  ownAddress: string,
  sets: Record<string, ChatNftSet>,
): { views: Record<string, ChatNftViews>; resolve: (key: string) => { collection: NftCollection; item: NftItem } | undefined } => {
  const { nftService } = useContainer();
  const addresses = [...new Set(Object.values(sets).map(set => set.address))];
  const collectionResults = useQueries({
    queries: addresses.map(address => ({
      queryKey: queryKeys.nftCollectionsOf(network.id, address),
      queryFn: (): Promise<NftCollection[]> => nftService.getCollectionsOf(address, network),
      staleTime: COLLECTIONS_STALE_MS,
    })),
  });
  const collectionOf = (address: string, ref: AiNftRef): NftCollection | undefined => {
    const collections = collectionResults[addresses.indexOf(address)]?.data ?? [];

    return collections.find(collection => (collection.collectionIds ?? [collection.id]).includes(ref.collectionId))
      ?? collections.find(collection => collection.packagePath === ref.packagePath);
  };
  const shown = Object.entries(sets).flatMap(([messageId, set]) => set.items.slice(0, MAX_SHOWN_NFTS).map(ref => ({
    messageId,
    set,
    ref,
    key: `${messageId}:${nftItemKey(ref)}`,
    collection: collectionOf(set.address, ref),
  })));
  const images = useNftImages(network, shown.map(({ key, ref, collection }) => ({
    key,
    packagePath: ref.packagePath,
    nftId: ref.nftId,
    // Until the collection is known, try the URI; an unsupported realm just answers empty.
    enabled: collection?.supportsTokenUri ?? true,
  })));
  const signature = JSON.stringify(shown.map(({ key, collection }) => [key, collection?.name, images[key]?.uri, images[key]?.loading]));

  // The signature carries every input, so the views only rebuild when something visible changed.
  const views = useMemo(() => {
    const result: Record<string, ChatNftViews> = {};

    for (const { messageId, set, ref, key, collection } of shown) {
      const entry = result[messageId] ??= { cards: [], more: Math.max(0, set.items.length - MAX_SHOWN_NFTS) };

      entry.cards.push({
        key,
        title: `#${ref.nftId}`,
        subtitle: collection?.name ?? lastSegment(ref.packagePath),
        imageUri: images[key]?.uri,
        imageLoading: images[key]?.loading ?? false,
        openable: collection !== undefined && set.address.toLowerCase() === ownAddress.toLowerCase(),
      });
    }

    return result;
    // eslint-disable-next-line @eslint-react/exhaustive-deps
  }, [signature, ownAddress]);

  // Only the account's own NFTs open the detail screen; another address's NFT cannot be sent from here.
  const resolve = (key: string): { collection: NftCollection; item: NftItem } | undefined => {
    const entry = shown.find(candidate => candidate.key === key);
    const collection = entry?.collection;

    if (!entry || !collection || entry.set.address.toLowerCase() !== ownAddress.toLowerCase()) {
      return undefined;
    }

    return {
      collection,
      item: { collectionId: entry.ref.collectionId, packagePath: entry.ref.packagePath, nftId: entry.ref.nftId, name: collection.name, symbol: collection.symbol },
    };
  };

  return { views, resolve };
};
