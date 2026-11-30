import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQueryClient } from '@tanstack/react-query';
import React, { ReactElement, useMemo, useState } from 'react';

import { NftCollectionPage } from '../../../components/pages';
import { toErrorMessage } from '../../../core/error-message';
import { nftItemKey } from '../../../domain/nft';
import { useNftImages } from '../../../hooks/use-nft-images';
import { usePullToRefresh } from '../../../hooks/use-pull-to-refresh';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { useAddressNftItemsQuery } from '../../../queries/explore.queries';
import { refetchUnresolvedNftUris, useNftItemsQuery } from '../../../queries/nft.queries';

export const NftCollectionScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'NftCollection'>): ReactElement => {
  const { collection, ownerAddress } = route.params;
  const { account, network } = useWalletSnapshot();
  const ownItemsQuery = useNftItemsQuery(ownerAddress ? null : account, network, collection);
  const addressItemsQuery = useAddressNftItemsQuery(network, ownerAddress, collection);
  const itemsQuery = ownerAddress ? addressItemsQuery : ownItemsQuery;
  const items = useMemo(() => itemsQuery.data?.pages.flatMap(page => page.items) ?? [], [itemsQuery.data]);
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

  const queryClient = useQueryClient();
  const [imageRetryKey, setImageRetryKey] = useState(0);
  const pull = usePullToRefresh(() => {
    setImageRetryKey(key => key + 1);
    return Promise.all([itemsQuery.refetch(), refetchUnresolvedNftUris(queryClient, network.id)]);
  });

  const handleLoadMore = (): void => {
    itemsQuery.fetchNextPage();
  };

  const handleOpen = (key: string): void => {
    const item = items.find(entry => nftItemKey(entry) === key);

    if (item) {
      navigation.navigate('NftDetail', { collection, item, ownerAddress });
    }
  };

  return (
    <NftCollectionPage
      name={collection.name}
      subtitle={collection.packagePath}
      thumbnailUri={thumbnail?.uri}
      thumbnailLoading={thumbnail?.loading}
      stats={[
        { label: 'Owned', value: String(collection.ownedCount) },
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
      onBack={navigation.goBack}
      refreshing={pull.refreshing}
      onRefresh={pull.onRefresh}
      imageRetryKey={imageRetryKey}
    />
  );
};
