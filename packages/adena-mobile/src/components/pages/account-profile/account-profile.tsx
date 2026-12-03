import React, { ReactElement } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { spacing, useRefreshControlColors } from '../../../theme';
import { Text } from '../../atoms';
import {
  ActivityList,
  ActivityListProps,
  AssetRow,
  AssetRowSkeleton,
  BottomSheet,
  EmptyState,
  InlineAlert,
  ListRow,
  NftCard,
  ProfileActionButton,
  ProfileHeader,
  Tabs,
  TokenImage,
} from '../../molecules';
import { AssetItemView, NftCardView } from '../../view-models';
import { useStyles } from './account-profile.styles';

export type ProfileTab = 'tokens' | 'nfts' | 'activity';

// Accounts have no on-chain name, so every profile shows the same placeholder avatar.
const AVATAR_LABEL = 'Acc';

export interface AccountProfilePageProps {
  address: string;
  tab: ProfileTab;
  onTabChange: (tab: ProfileTab) => void;
  assets: AssetItemView[];
  assetsLoading: boolean;
  assetsError?: string;
  collections: NftCardView[];
  nftSupported: boolean;
  nftLoading: boolean;
  nftError?: string;
  activity: ActivityListProps;
  refreshing: boolean;
  onRefresh: () => void;
  // Explorer link label, e.g. "View on Gnoscan"; the row is hidden without an explorer.
  explorerLabel?: string;
  menuVisible: boolean;
  onOpenMenu: () => void;
  onCloseMenu: () => void;
  onOpenExplorer: () => void;
  onCopyAddress: () => void;
  onShare: () => void;
  // Hidden without it, e.g. while a view-only wallet is selected.
  onSend?: () => void;
  onOpenToken: (tokenId: string) => void;
  onOpenCollection: (collectionId: string) => void;
  onBack: () => void;
}

const SKELETON_ROWS = 3;

const TokensTab = (props: AccountProfilePageProps): ReactElement => {
  const styles = useStyles();

  if (props.assetsLoading) {
    return (
      <View accessibilityLabel='Loading tokens' accessibilityState={{ busy: true }} style={styles.assetList}>
        {Array.from({ length: SKELETON_ROWS }, (_, index) => <AssetRowSkeleton key={index} />)}
      </View>
    );
  }

  if (props.assetsError) {
    return <InlineAlert tone='error' title='Unable to load tokens' description={props.assetsError} />;
  }

  return (
    <View style={styles.assetList}>
      {props.assets.map((asset) => {
        const handlePress = (): void => props.onOpenToken(asset.key);

        return (
          <AssetRow
            key={asset.key}
            name={asset.name}
            quantity={asset.quantity}
            value={asset.value}
            change={asset.change ? { label: asset.change, trend: asset.trend } : undefined}
            valueLoading={asset.valueLoading}
            icon={<TokenImage symbol={asset.symbol} localIcon={asset.localIcon} imageUrl={asset.imageUrl} />}
            onPress={handlePress}
          />
        );
      })}
    </View>
  );
};

const NftsTab = (props: AccountProfilePageProps): ReactElement => {
  const styles = useStyles();

  if (!props.nftSupported) {
    return <EmptyState title='NFTs are not available' description='This network does not provide NFT data.' />;
  }

  if (props.nftLoading) {
    return <Text variant='meta' color='secondary' align='center'>Loading collectibles…</Text>;
  }

  if (props.collections.length === 0) {
    return props.nftError
      ? <EmptyState title='Couldn’t load collectibles' description={props.nftError} />
      : <EmptyState title='No collectibles' />;
  }

  return (
    <View style={styles.grid}>
      {props.collections.map((collection) => {
        const handlePress = (): void => props.onOpenCollection(collection.key);

        return (
          <View key={collection.key} style={styles.gridCell}>
            <NftCard
              title={collection.title}
              subtitle={collection.subtitle}
              imageUri={collection.imageUri}
              imageLoading={collection.imageLoading}
              onPress={handlePress}
            />
          </View>
        );
      })}
    </View>
  );
};

export const AccountProfilePage = (props: AccountProfilePageProps): ReactElement => {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const refreshColors = useRefreshControlColors();

  const handleExplorer = (): void => {
    props.onCloseMenu();
    props.onOpenExplorer();
  };

  const handleCopy = (): void => {
    props.onCloseMenu();
    props.onCopyAddress();
  };

  const handleShare = (): void => {
    props.onCloseMenu();
    props.onShare();
  };

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: insets.bottom + spacing.space24 }}
        keyboardShouldPersistTaps='handled'
        refreshControl={<RefreshControl {...refreshColors} refreshing={props.refreshing} onRefresh={props.onRefresh} />}
      >
        <ProfileHeader
          address={props.address}
          avatarName={AVATAR_LABEL}
          avatarLabel={AVATAR_LABEL}
          action={props.onSend && <ProfileActionButton label='Send' icon='send' onPress={props.onSend} testID='profile-send' />}
          onCopyAddress={props.onCopyAddress}
          onBack={props.onBack}
          onOpenMenu={props.onOpenMenu}
        />
        <View style={styles.content}>
          <Tabs
            items={[{ key: 'tokens', label: 'Tokens' }, { key: 'nfts', label: 'NFTs' }, { key: 'activity', label: 'Activity' }]}
            selected={props.tab}
            onSelect={props.onTabChange}
          />
          {props.tab === 'tokens' && <TokensTab {...props} />}
          {props.tab === 'nfts' && <NftsTab {...props} />}
          {props.tab === 'activity' && <ActivityList {...props.activity} />}
        </View>
      </ScrollView>
      <BottomSheet visible={props.menuVisible} title='Account' onClose={props.onCloseMenu}>
        <View style={styles.menu}>
          {props.explorerLabel && <ListRow leadingIcon='globe' label={props.explorerLabel} onPress={handleExplorer} />}
          <ListRow leadingIcon='copy' label='Copy address' onPress={handleCopy} />
          <ListRow leadingIcon='share' label='Share' onPress={handleShare} />
        </View>
      </BottomSheet>
    </View>
  );
};
