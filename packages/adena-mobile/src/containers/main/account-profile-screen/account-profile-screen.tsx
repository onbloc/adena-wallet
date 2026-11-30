import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useMemo, useState } from 'react';
import { Linking, Share } from 'react-native';

import { ActivityListProps } from '../../../components/molecules';
import { AccountProfilePage, ProfileTab } from '../../../components/pages';
import { toErrorMessage } from '../../../core/error-message';
import { useContainer } from '../../../di/container-provider';
import { useCopyToClipboard } from '../../../hooks/use-copy-to-clipboard';
import { useNftImages } from '../../../hooks/use-nft-images';
import { usePullToRefresh } from '../../../hooks/use-pull-to-refresh';
import { useWalletAssets } from '../../../hooks/use-wallet-assets';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { groupActivities, toActivitySectionViews } from '../../../presenters/activity.presenter';
import { buildAssetViews, toAssetItem } from '../../../presenters/asset.presenter';
import { useAddressActivitiesQuery, useAddressHoldingsQuery, useAddressNftCollectionsQuery } from '../../../queries/explore.queries';
import { useTokenPricesQuery } from '../../../queries/token.queries';
import { useToastStore } from '../../../stores/toast.store';
import { accountExplorerUrl, explorerName } from '../../../utils/explorer';

// Read-only view of any address, opened from Search.
export const AccountProfileScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'AccountProfile'>): ReactElement => {
  const { address } = route.params;
  const { network } = useWalletSnapshot();
  const { nftService, activityService } = useContainer();
  const wallet = useWalletAssets();
  const copy = useCopyToClipboard();
  const showToast = useToastStore(state => state.show);
  const [tab, setTab] = useState<ProfileTab>('tokens');
  const [menuVisible, setMenuVisible] = useState(false);

  const holdings = useAddressHoldingsQuery(network, address);
  const heldTokens = useMemo(() => holdings.data?.tokens ?? [], [holdings.data]);
  const prices = useTokenPricesQuery(network, heldTokens);
  const assets = useMemo(
    () => buildAssetViews(heldTokens, holdings.data?.balances, prices.data, false, prices.isPending && prices.fetchStatus !== 'idle').map(toAssetItem),
    [heldTokens, holdings.data, prices.data, prices.isPending, prices.fetchStatus],
  );

  const collectionsQuery = useAddressNftCollectionsQuery(network, address, tab === 'nfts');
  const collections = collectionsQuery.data ?? [];
  const thumbnails = useNftImages(network, collections.map(collection => ({
    key: collection.id,
    packagePath: collection.packagePath,
    nftId: collection.thumbnailNftId,
    enabled: tab === 'nfts' && collection.supportsTokenUri,
  })));

  const activityQuery = useAddressActivitiesQuery(network, address, tab === 'activity');
  const activities = useMemo(() => activityQuery.data?.pages.flatMap(page => page.items) ?? [], [activityQuery.data]);
  const knownTokens = useMemo(() => [...heldTokens, ...wallet.allTokens], [heldTokens, wallet.allTokens]);
  const activity: ActivityListProps = {
    sections: useMemo(() => toActivitySectionViews(groupActivities(activities, knownTokens)), [activities, knownTokens]),
    supported: activityService.isSupported(network),
    loading: activityQuery.isPending && activityQuery.fetchStatus !== 'idle',
    error: activityQuery.error ? toErrorMessage(activityQuery.error) : undefined,
    hasMore: Boolean(activityQuery.hasNextPage),
    loadingMore: activityQuery.isFetchingNextPage,
    onLoadMore: () => activityQuery.fetchNextPage(),
    onOpen: (hash) => {
      const item = activities.find(entry => entry.hash === hash);

      if (item) {
        navigation.navigate('ActivityDetail', { activity: item });
      }
    },
  };

  const pull = usePullToRefresh(() => Promise.all([
    holdings.refetch(),
    prices.refetch(),
    tab === 'nfts' ? collectionsQuery.refetch() : undefined,
    tab === 'activity' ? activityQuery.refetch() : undefined,
  ]));

  const explorerUrl = accountExplorerUrl(network, address);

  const handleOpenExplorer = (): void => {
    if (explorerUrl) {
      Linking.openURL(explorerUrl).catch(() => showToast(`Couldn’t open ${explorerName(network)}`, 'error'));
    }
  };

  const handleCopyAddress = (): void => copy(address);

  const handleShare = (): void => {
    Share.share({ message: address }).catch(() => undefined);
  };

  const handleSend = (): void => navigation.navigate('SendAmount', { toAddress: address });

  // Tokens the wallet lists open their details; others open the add-token search prefilled.
  const handleOpenToken = (tokenId: string): void => {
    if (wallet.allTokens.some(token => token.id === tokenId)) {
      navigation.navigate('TokenDetails', { tokenId });
    }
    else {
      navigation.navigate('AddToken', { query: tokenId });
    }
  };

  const handleOpenCollection = (collectionId: string): void => {
    const collection = collections.find(item => item.id === collectionId);

    if (collection) {
      navigation.navigate('NftCollection', { collection, ownerAddress: address });
    }
  };

  const handleOpenMenu = (): void => setMenuVisible(true);

  const handleCloseMenu = (): void => setMenuVisible(false);

  return (
    <AccountProfilePage
      address={address}
      tab={tab}
      onTabChange={setTab}
      assets={assets}
      assetsLoading={holdings.isPending}
      assetsError={holdings.error ? toErrorMessage(holdings.error) : undefined}
      collections={collections.map(collection => ({
        key: collection.id,
        title: collection.name,
        subtitle: `${collection.ownedCount} owned`,
        imageUri: thumbnails[collection.id]?.uri,
        imageLoading: thumbnails[collection.id]?.loading ?? false,
      }))}
      nftSupported={nftService.isSupported(network)}
      nftLoading={collectionsQuery.isPending && collectionsQuery.fetchStatus !== 'idle'}
      nftError={collectionsQuery.error ? toErrorMessage(collectionsQuery.error) : undefined}
      activity={activity}
      refreshing={pull.refreshing}
      onRefresh={pull.onRefresh}
      explorerLabel={explorerUrl ? `View on ${explorerName(network)}` : undefined}
      menuVisible={menuVisible}
      onOpenMenu={handleOpenMenu}
      onCloseMenu={handleCloseMenu}
      onOpenExplorer={handleOpenExplorer}
      onCopyAddress={handleCopyAddress}
      onShare={handleShare}
      onSend={handleSend}
      onOpenToken={handleOpenToken}
      onOpenCollection={handleOpenCollection}
      onBack={navigation.goBack}
    />
  );
};
