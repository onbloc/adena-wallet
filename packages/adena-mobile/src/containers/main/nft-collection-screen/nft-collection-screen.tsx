import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQueryClient } from '@tanstack/react-query';
import React, { ReactElement, useMemo, useState } from 'react';

import { NftCollectionPage } from '../../../components/pages';
import { toErrorMessage } from '../../../core/error-message';
import { useContainer } from '../../../di/container-provider';
import { NftItem, nftItemKey } from '../../../domain/nft';
import { useFavorites } from '../../../hooks/use-favorites';
import { useNftImages } from '../../../hooks/use-nft-images';
import { usePullToRefresh } from '../../../hooks/use-pull-to-refresh';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { useAddressNftItemsQuery, useCollectionItemsQuery } from '../../../queries/explore.queries';
import { refetchUnresolvedNftUris, useNftCollectionLogos, useNftItemsQuery } from '../../../queries/nft.queries';

export const NftCollectionScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'NftCollection'>): ReactElement => {
  const { collection, ownerAddress, allItems = false } = route.params;
  const { account, network } = useWalletSnapshot();
  const { favoriteService } = useContainer();
  const favorites = useFavorites(network.id);
  const ownItemsQuery = useNftItemsQuery(ownerAddress || allItems ? null : account, network, collection);
  const addressItemsQuery = useAddressNftItemsQuery(network, allItems ? undefined : ownerAddress, collection);
  const collectionItemsQuery = useCollectionItemsQuery(network, collection, allItems);
  const itemsQuery = allItems ? collectionItemsQuery : ownerAddress ? addressItemsQuery : ownItemsQuery;
  // Every item of a collection carries its own owner.
  const items: (NftItem & { ownerAddress?: string })[] = useMemo(() => itemsQuery.data?.pages.flatMap(page => page.items) ?? [], [itemsQuery.data]);
  const images = useNftImages(network, items.map(item => ({
    key: nftItemKey(item),
    packagePath: item.packagePath,
    nftId: item.nftId,
    enabled: collection.supportsTokenUri,
  })));
  const thumbnail = useNftImages(network, [{
    key: collection.id,
    packagePath: collection.packagePath,
    nftId: collection.thumbnailNftId,
    enabled: collection.supportsTokenUri,
  }])[collection.id];

  const logos = useNftCollectionLogos(network);
  const queryClient = useQueryClient();
  const [imageRetryKey, setImageRetryKey] = useState(0);
  const pull = usePullToRefresh(() => {
    setImageRetryKey(key => key + 1);
    return Promise.all([itemsQuery.refetch(), refetchUnresolvedNftUris(queryClient, network.id)]);
  });

  const handleToggleFavorite = (): void => {
    favoriteService.toggleCollection(network.id, collection.id);
  };

  const handleLoadMore = (): void => {
    itemsQuery.fetchNextPage();
  };

  const handleOpen = (key: string): void => {
    const item = items.find(entry => nftItemKey(entry) === key);

    if (item) {
      navigation.navigate('NftDetail', {
        collection,
        item: { collectionId: item.collectionId, packagePath: item.packagePath, nftId: item.nftId, name: item.name, symbol: item.symbol },
        // The selection these items were listed for; a later send is pinned to it.
        origin: { networkId: network.id, accountId: account?.id ?? null },
        ownerAddress: item.ownerAddress ?? ownerAddress,
        viewOnly: allItems || undefined,
      });
    }
  };

  return (
    <NftCollectionPage
      name={collection.name}
      subtitle={collection.packagePath}
      thumbnailUri={thumbnail?.uri}
      thumbnailLoading={thumbnail?.loading}
      logoUrl={logos[collection.packagePath]}
      stats={[
        ...(allItems ? [] : [{ label: 'Owned', value: String(collection.ownedCount) }]),
        { label: 'Symbol', value: collection.symbol },
        { label: 'Network', value: network.networkName },
      ]}
      items={items.map((item) => {
        const key = nftItemKey(item);

        return { key, title: `#${item.nftId}`, subtitle: item.name, imageUri: images[key]?.uri, imageLoading: images[key]?.loading ?? false };
      })}
      loading={itemsQuery.isPending}
      error={itemsQuery.error ? toErrorMessage(itemsQuery.error) : undefined}
      hasMore={Boolean(itemsQuery.hasNextPage)}
      loadingMore={itemsQuery.isFetchingNextPage}
      onLoadMore={handleLoadMore}
      onOpen={handleOpen}
      favorite={favorites.collections.includes(collection.id)}
      onToggleFavorite={handleToggleFavorite}
      onBack={navigation.goBack}
      refreshing={pull.refreshing}
      onRefresh={pull.onRefresh}
      imageRetryKey={imageRetryKey}
    />
  );
};
