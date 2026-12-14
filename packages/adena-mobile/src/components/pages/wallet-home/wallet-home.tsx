import React, { ReactElement, RefObject, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AvatarColor } from '../../../domain/account';
import { LocalTokenIcon } from '../../../domain/token';
import { sizes, useRefreshControlColors, useThemeColors } from '../../../theme';
import { formatAddress } from '../../../utils/address';
import { Badge, Button, Icon, IconButton, IconName, Text, TextColor } from '../../atoms';
import {
  ActionGrid,
  ActivityList,
  ActivityListProps,
  AssetRow,
  AssetRowSkeleton,
  BalanceCard,
  BottomSheet,
  EmptyState,
  InlineAlert,
  NftCard,
  PopoverMenu,
  PopoverMenuItem,
  SectionLabel,
  Tabs,
  TokenImage,
  useFloatingNavigationClearance,
  WalletAvatar,
} from '../../molecules';
import { AssetItemView, NftCardView, Trend } from '../../view-models';
import { useStyles, VIEW_ONLY_ICON_SIZE } from './wallet-home.styles';

export type HomeTab = 'tokens' | 'nfts' | 'activity';

// A token of the network shown to a brand-new wallet, with its market price and 24h change.
export interface ExploreTokenView {
  key: string;
  name: string;
  symbol: string;
  localIcon?: LocalTokenIcon;
  imageUrl?: string;
  price?: string;
  change?: string;
  trend: Trend;
}

export interface WalletHomePageProps {
  accountName: string;
  accountAvatarColor?: AvatarColor;
  accountAvatarPhoto?: string;
  address: string;
  networkName: string;
  isTestnet: boolean;
  headline?: string;
  headlineCaption?: string;
  // `success` / `error` tint the caption on the balance card; other values keep it muted.
  headlineCaptionColor?: TextColor;
  headlineLoading: boolean;
  // Portfolio value over the day, drawn on the balance card.
  headlineSeries?: number[];
  headlineSeriesTrend?: Trend;
  error?: string;
  // Until the list and balances are in, a skeleton list replaces the rows.
  assetsLoading?: boolean;
  assetPlaceholderCount?: number;
  assets: AssetItemView[];
  // Tokens the user hid in Manage tokens, listed under a collapsible "Hidden tokens (N)" row.
  hiddenCount?: number;
  hiddenAssets?: AssetItemView[];
  hiddenExpanded?: boolean;
  onToggleHidden?: () => void;
  // Wallet holds no balance: getting-started rows replace the token list.
  emptyGuide?: boolean;
  // "Get started with ADENA" guide row; hidden when omitted.
  onGetStarted?: () => void;
  // Brand-new wallet (no balance, no history): setup cards and Explore tokens replace the tabs.
  firstWallet?: boolean;
  // Not yet known whether the first-wallet layout applies: a neutral skeleton stands in for either layout.
  layoutPending?: boolean;
  exploreTokens?: ExploreTokenView[];
  exploreTokensLoading?: boolean;
  onOpenExploreToken?: (key: string) => void;
  // Same list as the Activity screen.
  activity: ActivityListProps;
  // Image-only cards, one per collection.
  collections: NftCardView[];
  nftSupported: boolean;
  nftLoading: boolean;
  // Load failure with nothing to show; replaces the empty state with a retry.
  nftError?: string;
  onRetryNfts?: () => void;
  tab: HomeTab;
  refreshing: boolean;
  // Bumped per refresh so artwork that failed to render is tried again.
  imageRetryKey?: number;
  onRefresh: () => void;
  onTabChange: (tab: HomeTab) => void;
  onCopyAddress: () => void;
  onOpenAccounts: () => void;
  onOpenSettings: () => void;
  onScan: () => void;
  onOpenToken: (tokenId: string) => void;
  onOpenCollection: (collectionId: string) => void;
  onManageTokens: () => void;
  // The action grid holds Send and Receive only; Scan sits in the header, Swap in the bottom navigation.
  onSend: () => void;
  onReceive: () => void;
  // Shown until a new wallet's recovery phrase was viewed or its cloud backup confirmed.
  onBackUpPhrase?: () => void;
  // Hidden when the account holds no NFTs; collections the user hid still count.
  onManageNfts?: () => void;
  // Long-press menu on a collection card; no menu when both are omitted.
  onShareCollection?: (collectionId: string) => void;
  onHideCollection?: (collectionId: string) => void;
  // Watch-only wallet: no action grid, backup reminder or Manage tokens, plus a view-only footer.
  viewOnly?: boolean;
}

interface NftGridProps {
  collections: NftCardView[];
  // Scroll view the cards move in; a long-pressed card's lit copy is clipped to it.
  viewportRef?: RefObject<React.ComponentRef<typeof ScrollView> | null>;
  imageRetryKey?: number;
  onOpen: (key: string) => void;
  onShare?: (key: string) => void;
  onHide?: (key: string) => void;
}

const NftGrid = ({ collections, viewportRef, imageRetryKey, onOpen, onShare, onHide }: NftGridProps): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.grid}>
      {collections.map((collection) => {
        const handlePress = (): void => onOpen(collection.key);
        const menuItems: PopoverMenuItem[] = [
          ...(onShare ? [{ key: 'share', label: 'Share', onPress: () => onShare(collection.key) }] : []),
          ...(onHide ? [{ key: 'hide', label: 'Hide collection', icon: 'eye' as const, destructive: true, onPress: () => onHide(collection.key) }] : []),
        ];
        const renderCard = (onLongPress?: () => void): ReactElement => (
          <NftCard
            imageOnly
            title={collection.title}
            imageUri={collection.imageUri}
            imageLoading={collection.imageLoading}
            imageRetryKey={imageRetryKey}
            onPress={handlePress}
            onLongPress={onLongPress}
          />
        );

        return (
          <View key={collection.key} style={styles.gridCell}>
            {menuItems.length > 0 ? <PopoverMenu items={menuItems} renderTrigger={renderCard} clipRef={viewportRef} /> : renderCard()}
          </View>
        );
      })}
    </View>
  );
};

const DEFAULT_PLACEHOLDER_ROWS = 3;
const EXPLORE_PLACEHOLDER_ROWS = 4;

// Grey pill with the eye pinned left and the label centered.
const ViewOnlyFooter = (): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();

  return (
    <View style={styles.viewOnlyFooter} testID='home-view-only'>
      <View style={styles.viewOnlyIcon}>
        <Icon name='eye' size={VIEW_ONLY_ICON_SIZE} color={colors.icon.primary} />
      </View>
      <Text variant='row' align='center' numberOfLines={1}>This is a view-only wallet</Text>
    </View>
  );
};

const AssetListSkeleton = ({ count }: { count: number }): ReactElement => {
  const styles = useStyles();

  return (
    <View accessibilityLabel='Loading tokens' accessibilityState={{ busy: true }} style={styles.assetList}>
      {Array.from({ length: count }, (_, index) => <AssetRowSkeleton key={index} />)}
    </View>
  );
};

interface AssetListProps {
  assets: AssetItemView[];
  onOpen: (key: string) => void;
  // Hidden token rows show the quantity only.
  quantityOnly?: boolean;
  testID?: string;
}

const AssetList = ({ assets, onOpen, quantityOnly = false, testID }: AssetListProps): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.assetList} testID={testID}>
      {assets.map((asset) => {
        const handlePress = (): void => onOpen(asset.key);

        return (
          <AssetRow
            key={asset.key}
            name={asset.name}
            quantity={asset.quantity}
            value={quantityOnly ? undefined : asset.value}
            change={!quantityOnly && asset.change ? { label: asset.change, trend: asset.trend } : undefined}
            loading={asset.loading}
            valueLoading={!quantityOnly && asset.valueLoading}
            compact={quantityOnly}
            icon={<TokenImage symbol={asset.symbol} localIcon={asset.localIcon} imageUrl={asset.imageUrl} />}
            onPress={handlePress}
          />
        );
      })}
    </View>
  );
};

interface GuideRowProps {
  icon: IconName;
  title: string;
  description: string;
  // Short status before the chevron, e.g. "Required" or "Swipe".
  status?: string;
  accessibilityLabel?: string;
  // Without a handler the row is informational: no chevron, not pressable.
  onPress?: () => void;
  testID?: string;
}

const GuideRow = ({ icon, title, description, status, accessibilityLabel, onPress, testID }: GuideRowProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const content = (
    <>
      <Icon name={icon} size={24} color={colors.icon.primary} />
      <View style={styles.reminderTexts}>
        <Text variant='row'>{title}</Text>
        <Text variant='meta' color='secondary' style={styles.reminderDescription}>{description}</Text>
      </View>
      {status && <Text variant='meta' color='secondary'>{status}</Text>}
      {onPress && <Icon name='chevronRight' size={20} color={colors.icon.primary} />}
    </>
  );

  if (!onPress) {
    return <View accessible accessibilityLabel={accessibilityLabel ?? `${title}. ${description}`} testID={testID} style={styles.reminder}>{content}</View>;
  }

  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={accessibilityLabel ?? title}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [styles.reminder, pressed && styles.pressed]}
    >
      {content}
    </Pressable>
  );
};

const BackupReminder = ({ onPress }: { onPress: () => void }): ReactElement => (
  <GuideRow
    icon='shield'
    title='Back up your wallet'
    description='Set up a recovery plan if you ever lose your phone or get a new one.'
    status='Required'
    accessibilityLabel='Back up your wallet, required'
    onPress={onPress}
    testID='home-backup-reminder'
  />
);

interface SetupCard extends GuideRowProps {
  key: string;
}

// Swipeable first-wallet cards, one per page; the first hints at the swipe while more cards follow.
const SetupCarousel = ({ cards }: { cards: SetupCard[] }): ReactElement => {
  // Pages span the content column, which is inset from the window on both sides.
  const width = useWindowDimensions().width - sizes.screenInset * 2;

  return (
    <ScrollView horizontal pagingEnabled showsHorizontalScrollIndicator={false} nestedScrollEnabled keyboardShouldPersistTaps='handled' testID='home-setup-cards'>
      {cards.map(({ key, ...card }, index) => (
        <View key={key} style={{ width }}>
          <GuideRow {...card} status={index === 0 && cards.length > 1 ? 'Swipe' : card.status} />
        </View>
      ))}
    </ScrollView>
  );
};

const ExploreTokenList = ({ tokens, loading, onOpen }: { tokens: ExploreTokenView[]; loading: boolean; onOpen?: (key: string) => void }): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.exploreSection} testID='home-explore-tokens'>
      <SectionLabel label='Explore tokens' />
      {loading
        ? <AssetListSkeleton count={EXPLORE_PLACEHOLDER_ROWS} />
        : (
            <View style={styles.assetList}>
              {tokens.map(token => (
                <AssetRow
                  key={token.key}
                  name={token.name}
                  quantity={token.symbol}
                  value={token.price}
                  change={token.change ? { label: token.change, trend: token.trend } : undefined}
                  icon={<TokenImage symbol={token.symbol} localIcon={token.localIcon} imageUrl={token.imageUrl} />}
                  onPress={onOpen ? (): void => onOpen(token.key) : undefined}
                />
              ))}
            </View>
          )}
    </View>
  );
};

export const WalletHomePage = (props: WalletHomePageProps): ReactElement => {
  const refreshColors = useRefreshControlColors();
  const styles = useStyles();
  const colors = useThemeColors();
  const bottomClearance = useFloatingNavigationClearance();
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const hiddenCount = props.hiddenCount ?? 0;
  const [hiddenHelpVisible, setHiddenHelpVisible] = useState(false);
  const showGuide = Boolean(props.emptyGuide) && !props.viewOnly && !props.assetsLoading;
  const layoutPending = Boolean(props.layoutPending) && !props.viewOnly;
  const firstWallet = Boolean(props.firstWallet) && !props.viewOnly && !props.assetsLoading && !layoutPending;
  const regular = !firstWallet && !layoutPending;
  const setupCards: SetupCard[] = [
    { key: 'welcome', icon: 'info', title: 'Welcome to ADENA', description: 'Finish setting up your wallet to begin swapping in seconds.', testID: 'home-setup-welcome' },
    ...(props.onBackUpPhrase
      ? [{
          key: 'backup',
          icon: 'shield' as const,
          title: 'Back up your wallet',
          description: 'Set up a recovery plan if you ever lose your phone or get a new one.',
          status: 'Required',
          accessibilityLabel: 'Back up your wallet, required',
          onPress: props.onBackUpPhrase,
          testID: 'home-backup-reminder',
        }]
      : []),
    {
      key: 'receive',
      icon: 'receive',
      title: 'Receive funds',
      description: 'Transfer tokens from another wallet or crypto exchange.',
      onPress: props.onReceive,
      testID: 'home-guide-receive',
    },
    ...(props.onGetStarted
      ? [{
          key: 'get-started',
          icon: 'shield' as const,
          title: 'Get started with ADENA',
          description: 'Explore and learn the essentials of your new wallet.',
          onPress: props.onGetStarted,
          testID: 'home-guide-get-started',
        }]
      : []),
  ];
  const showExplore = firstWallet && (props.exploreTokensLoading || (props.exploreTokens?.length ?? 0) > 0);

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <View style={styles.topBar}>
        <View style={styles.identity}>
          {/* Extra touch target; screen readers use the name button below. */}
          <Pressable onPress={props.onOpenAccounts} accessible={false} importantForAccessibility='no-hide-descendants'>
            <WalletAvatar name={props.accountName} size={40} color={props.accountAvatarColor} imageUri={props.accountAvatarPhoto} viewOnly={props.viewOnly} />
          </Pressable>
          <View style={styles.identityTexts}>
            <Pressable accessibilityRole='button' accessibilityLabel='Switch account' onPress={props.onOpenAccounts} style={styles.identityName}>
              <Text variant='row' numberOfLines={1}>{props.accountName}</Text>
            </Pressable>
            <Pressable
              accessibilityRole='button'
              accessibilityLabel='Copy address'
              onPress={props.onCopyAddress}
              hitSlop={{ top: 4, bottom: 8 }}
              style={({ pressed }) => [styles.address, pressed && styles.pressed]}
            >
              <Text variant='meta' color='secondary' numberOfLines={1}>{formatAddress(props.address)}</Text>
            </Pressable>
          </View>
        </View>
        <View style={styles.headerActions}>
          <IconButton icon='scan' accessibilityLabel='Scan' onPress={props.onScan} testID='home-scan' />
          <IconButton icon='settings' accessibilityLabel='Settings' onPress={props.onOpenSettings} testID='home-settings' />
        </View>
      </View>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[styles.content, { paddingBottom: bottomClearance }]}
        keyboardShouldPersistTaps='handled'
        refreshControl={<RefreshControl {...refreshColors} refreshing={props.refreshing} onRefresh={props.onRefresh} />}
      >
        {props.isTestnet && (
          <View style={styles.network}>
            <Badge label={props.networkName} tone='warning' />
          </View>
        )}
        <BalanceCard
          value={props.headline}
          caption={props.headlineCaption}
          captionColor={props.headlineCaptionColor}
          loading={props.headlineLoading}
          series={firstWallet ? undefined : props.headlineSeries}
          seriesTrend={props.headlineSeriesTrend}
          plain={firstWallet || layoutPending}
        />
        {props.error && <InlineAlert tone='error' title='Unable to load balances' description={props.error} />}
        {!props.viewOnly && (
          <ActionGrid
            items={[
              { key: 'send', label: 'Send', icon: 'send', onPress: props.onSend, testID: 'home-send' },
              { key: 'receive', label: 'Receive', icon: 'receive', onPress: props.onReceive, testID: 'home-receive' },
            ]}
          />
        )}
        {layoutPending && <AssetListSkeleton count={props.assetPlaceholderCount || DEFAULT_PLACEHOLDER_ROWS} />}
        {firstWallet && <SetupCarousel cards={setupCards} />}
        {showExplore && <ExploreTokenList tokens={props.exploreTokens ?? []} loading={Boolean(props.exploreTokensLoading)} onOpen={props.onOpenExploreToken} />}
        {regular && !props.viewOnly && props.onBackUpPhrase && <BackupReminder onPress={props.onBackUpPhrase} />}
        {regular && (
          <Tabs
            fill
            items={[{ key: 'tokens', label: 'Tokens' }, { key: 'nfts', label: 'NFTs' }, { key: 'activity', label: 'Activity' }]}
            selected={props.tab}
            onSelect={props.onTabChange}
          />
        )}
        {regular && props.tab === 'activity' && <ActivityList {...props.activity} timeline />}
        {regular && props.tab === 'tokens' && (
          <>
            {props.assetsLoading
              ? <AssetListSkeleton count={props.assetPlaceholderCount || DEFAULT_PLACEHOLDER_ROWS} />
              : showGuide
                ? (
                    <View testID='home-empty-guide'>
                      <GuideRow
                        icon='receive'
                        title='Receive funds'
                        description='Transfer tokens from another wallet or crypto exchange.'
                        onPress={props.onReceive}
                        testID='home-guide-receive'
                      />
                      {props.onGetStarted && (
                        <GuideRow
                          icon='shield'
                          title='Get started with ADENA'
                          description='Explore and learn the essentials of your new wallet.'
                          onPress={props.onGetStarted}
                          testID='home-guide-get-started'
                        />
                      )}
                    </View>
                  )
                : <AssetList assets={props.assets} onOpen={props.onOpenToken} />}
            {hiddenCount > 0 && props.onToggleHidden && (
              <Pressable
                accessibilityRole='button'
                accessibilityState={{ expanded: Boolean(props.hiddenExpanded) }}
                onPress={props.onToggleHidden}
                testID='home-hidden-tokens'
                style={({ pressed }) => [styles.hiddenToggle, props.hiddenExpanded && styles.hiddenToggleExpanded, pressed && styles.pressed]}
              >
                <Text variant={props.hiddenExpanded ? 'section' : 'meta'} color='secondary'>{`Hidden tokens (${hiddenCount})`}</Text>
                {/* View-only wallets show a plain centered line, as in the design. */}
                {!props.viewOnly && <Icon name={props.hiddenExpanded ? 'chevronUp' : 'chevronDown'} size={16} color={colors.icon.secondary} />}
              </Pressable>
            )}
            {hiddenCount > 0 && props.hiddenExpanded && (
              <>
                <AssetList assets={props.hiddenAssets ?? []} onOpen={props.onOpenToken} quantityOnly testID='home-hidden-token-list' />
                <Pressable
                  accessibilityRole='button'
                  onPress={() => setHiddenHelpVisible(true)}
                  testID='home-hidden-tokens-help'
                  style={({ pressed }) => [styles.hiddenHelp, pressed && styles.pressed]}
                >
                  <Icon name='info' size={14} color={colors.icon.primary} />
                  <Text variant='meta'>Learn more about hidden tokens</Text>
                </Pressable>
              </>
            )}
            {!props.viewOnly && <Button label='Manage tokens' tone='tertiary' size='compact' onPress={props.onManageTokens} />}
          </>
        )}
        {regular && props.tab === 'nfts' && (
          !props.nftSupported
            ? <EmptyState title='NFTs are not available' description='This network does not provide NFT data.' />
            : props.nftLoading
              ? <Text variant='meta' color='secondary' align='center' style={styles.loading}>Loading collectibles…</Text>
              : props.collections.length === 0
                ? props.nftError
                  ? <EmptyState title='Couldn’t load collectibles' description={props.nftError} actionLabel='Try again' onAction={props.onRetryNfts} />
                  : <EmptyState title='No collectibles yet' />
                : (
                    <NftGrid
                      collections={props.collections}
                      viewportRef={scrollRef}
                      imageRetryKey={props.imageRetryKey}
                      onOpen={props.onOpenCollection}
                      onShare={props.onShareCollection}
                      onHide={props.onHideCollection}
                    />
                  )
        )}
        {regular && props.tab === 'nfts' && props.nftSupported && props.onManageNfts && (
          <Button label='Manage NFTs' tone='tertiary' size='compact' onPress={props.onManageNfts} />
        )}
        {props.viewOnly && <ViewOnlyFooter />}
      </ScrollView>
      <BottomSheet
        visible={hiddenHelpVisible}
        icon='eyeOff'
        title='Hidden tokens'
        description='These are tokens you hid from Manage tokens or a token’s menu. They stay in your wallet but are left out of your total balance. Show them again from the same place.'
        onClose={() => setHiddenHelpVisible(false)}
      >
        <Button label='Got it' onPress={() => setHiddenHelpVisible(false)} />
      </BottomSheet>
    </SafeAreaView>
  );
};
