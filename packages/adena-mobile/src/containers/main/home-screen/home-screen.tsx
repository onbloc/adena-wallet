import { useQuery, useQueryClient } from '@tanstack/react-query';
import React, { ReactElement, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Share } from 'react-native';

import { HomeTab, WalletHomePage } from '../../../components/pages';
import { ADENA_LINKS } from '../../../config/endpoints';
import { toErrorMessage } from '../../../core/error-message';
import { useContainer } from '../../../di/container-provider';
import { isWatchAccount } from '../../../domain/account';
import { ActivityFilterKind } from '../../../domain/activity';
import { useActivityList } from '../../../hooks/use-activity-list';
import { useCopyToClipboard } from '../../../hooks/use-copy-to-clipboard';
import { useNftImages } from '../../../hooks/use-nft-images';
import { usePortfolioSeries } from '../../../hooks/use-portfolio-series';
import { usePreference } from '../../../hooks/use-preference';
import { usePullToRefresh } from '../../../hooks/use-pull-to-refresh';
import { useWalletAssets } from '../../../hooks/use-wallet-assets';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainTabScreenProps } from '../../../navigation/screen-props';
import { toAvatarColor } from '../../../presenters/account.presenter';
import { buildAssetViews, filterPortfolioAssets, toAssetItem } from '../../../presenters/asset.presenter';
import { refetchUnresolvedNftUris, useNftCollectionsQuery } from '../../../queries/nft.queries';
import { useTokenBalancesQuery } from '../../../queries/token.queries';
import { useTopTokens } from '../../../queries/top-tokens.queries';
import { isCloudBackupConfirmed } from '../../../services/cloud-backup.service';
import { NftService } from '../../../services/nft.service';
import { useSessionStore } from '../../../stores/session.store';
import { useToastStore } from '../../../stores/toast.store';
import { compareAmount } from '../../../utils/amount';
import { realmExplorerUrl } from '../../../utils/explorer';
import { changeTrend, formatBalanceChange, formatUSD, Trend } from '../../../utils/price';

const MAX_PLACEHOLDER_ROWS = 6;
const EXPLORE_TOKEN_LIMIT = 4;
const ALL_ACTIVITY = { kind: ActivityFilterKind.ALL } as const;

export const HomeScreen = ({ navigation, route }: MainTabScreenProps<'Wallet'>): ReactElement => {
  const { account, network, address } = useWalletSnapshot();
  const wallet = useWalletAssets();
  const hideSmallBalances = usePreference('hideSmallBalances');
  const hideUnknownTokens = usePreference('hideUnknownTokens');
  const { nftService, accountPhotoService, backupReminder, cloudBackupService, accountService } = useContainer();
  const showToast = useToastStore(state => state.show);

  useSessionStore(state => state.revision);
  const bumpRevision = useSessionStore(state => state.bumpRevision);
  const reminderKeyringId = backupReminder.getKeyringId();
  // A keyring removed since then no longer needs the reminder.
  const reminderActive = reminderKeyringId !== null && accountService.getKeyAccounts().some(item => item.keyringId === reminderKeyringId);
  // A cloud upload still pending at onboarding clears the reminder once the provider confirms it.
  const cloudStatus = useQuery({
    queryKey: ['backup-reminder', 'cloud-status', reminderKeyringId],
    queryFn: () => cloudBackupService.getStatus(),
    enabled: reminderActive,
    retry: false,
  });

  useEffect(() => {
    if (reminderKeyringId && (!reminderActive || isCloudBackupConfirmed(cloudStatus.data))) {
      backupReminder.clear(reminderKeyringId);
      bumpRevision();
    }
  }, [backupReminder, bumpRevision, cloudStatus.data, reminderActive, reminderKeyringId]);
  const collectionsQuery = useNftCollectionsQuery(account, network);
  const collections = {
    ...collectionsQuery,
    data: collectionsQuery.data && account
      ? NftService.arrange(collectionsQuery.data, nftService.getPreferences(account, network))
      : collectionsQuery.data,
  };
  const copy = useCopyToClipboard();
  const [tab, setTab] = useState<HomeTab>('tokens');
  const requestedTab = route.params?.tab;
  const [seenRequest, setSeenRequest] = useState<HomeTab | undefined>(undefined);
  // Activity selected by a request (a send, a notification) rather than by the user.
  const [activityRequested, setActivityRequested] = useState(false);

  // A requested tab applies once and the param is cleared, so asking for the same tab again later still switches to it.
  if (requestedTab !== seenRequest) {
    setSeenRequest(requestedTab);

    if (requestedTab) {
      setTab(requestedTab);
      setActivityRequested(requestedTab === 'activity');
    }
  }

  useEffect(() => {
    if (requestedTab) {
      navigation.setParams({ tab: undefined });
    }
  }, [navigation, requestedTab]);

  const activityList = useActivityList(ALL_ACTIVITY, wallet.allTokens, activity => navigation.navigate('ActivityDetail', { activity }));
  // Tokens switched off in Manage tokens; balances load only while the section is open.
  const hiddenTokens = useMemo(() => wallet.allTokens.filter(token => !token.visible), [wallet.allTokens]);
  const [hiddenExpanded, setHiddenExpanded] = useState(false);
  const queryClient = useQueryClient();
  const [imageRetryKey, setImageRetryKey] = useState(0);
  const thumbnails = useNftImages(network, (collections.data ?? []).map(collection => ({
    key: collection.id,
    packagePath: collection.packagePath,
    nftId: collection.thumbnailNftId,
    enabled: tab === 'nfts' && collection.supportsTokenUri,
  })));

  // Portfolio value leads when prices exist; otherwise the native balance is the headline.
  // The header waits for prices too, so it never shows the native balance and then jumps to USD.
  const assetsLoading = wallet.status === 'loading';
  const headlineLoading = assetsLoading || wallet.pricesLoading;
  const native = wallet.assets.find(asset => asset.token.isNative);
  // The total keeps every visible token; the filters only declutter the list.
  const portfolio = wallet.portfolio;
  const listedAssets = filterPortfolioAssets(wallet.assets, wallet.tokens, { hideSmallBalances, hideUnknownTokens });
  const changeAmount = portfolio && portfolio.change24h !== null
    ? portfolio.usd - portfolio.usd / (1 + portfolio.change24h / 100)
    : null;
  const changeRate = portfolio?.change24h ?? null;
  const headlineTrend = changeTrend(changeRate);

  // Settled with every visible balance known and zero.
  const emptyWallet = wallet.status === 'ready' && !wallet.error
    && wallet.assets.every(asset => asset.amount !== undefined && compareAmount(asset.amount, '0') <= 0);
  const viewOnly = isWatchAccount(account);
  // An empty wallet also checks its hidden tokens, which are otherwise loaded only while the section is open.
  const hiddenQueried = hiddenTokens.length > 0 && (hiddenExpanded || (emptyWallet && !viewOnly));
  const hiddenBalances = useTokenBalancesQuery(account, network, hiddenQueried ? hiddenTokens : []);
  // First-wallet home: a signing account with no balance (hidden tokens included), no NFT collection (hidden ones included)
  // and no history (when the network keeps history). Derived from the chain each time, so it ends once anything shows up.
  // Each check counts once it arrived (a failed refetch keeps it); failed or offline before that it is unknown, not loading.
  const history = activityList.listProps;
  const historyPending = history.supported && history.loading && !activityList.paused;
  const historyEmpty = !history.supported || (activityList.loaded && history.sections.length === 0);
  const nftsPending = collectionsQuery.isPending && collectionsQuery.fetchStatus === 'fetching';
  const holdsNfts = (collectionsQuery.data?.length ?? 0) > 0;
  const hiddenPending = hiddenQueried && hiddenBalances.fetchStatus === 'fetching'
    && (hiddenBalances.isPending || hiddenBalances.isPlaceholderData);
  const holdsHidden = !hiddenPending && hiddenTokens.some((token) => {
    const amount = hiddenBalances.data?.[token.id];

    return amount !== undefined && compareAmount(amount, '0') > 0;
  });
  const holdsNothing = !holdsNfts && !holdsHidden;
  const checksPending = historyPending || nftsPending || hiddenPending;
  const firstWallet = emptyWallet && !viewOnly && holdsNothing && !checksPending && historyEmpty;
  // An empty wallet waits for these checks so the first-wallet layout does not swap in late; settled history with entries rules it out.
  const waitingForHoldings = emptyWallet && !viewOnly && holdsNothing && (historyPending || historyEmpty) && checksPending;
  // Until balances (and, for an empty wallet, the checks above) settle, either layout could follow.
  const layoutPending = !viewOnly && (assetsLoading || waitingForHoldings);
  const topTokens = useTopTokens(network, EXPLORE_TOKEN_LIMIT, firstWallet);

  // The first-wallet layout has no tabs, so Activity asked of Home (a send, a notification) opens the Activity tab of the app.
  // A user-picked Activity tab, or a layout that turns first-wallet while Home is in the background, just drops the selection.
  const [activityRedirects, setActivityRedirects] = useState(0);

  if (firstWallet && tab === 'activity') {
    setTab('tokens');
    setActivityRequested(false);

    if (activityRequested) {
      setActivityRedirects(count => count + 1);
    }
  }

  const handledRedirectsRef = useRef(0);

  useEffect(() => {
    if (activityRedirects === handledRedirectsRef.current) {
      return;
    }

    handledRedirectsRef.current = activityRedirects;

    if (navigation.isFocused()) {
      navigation.navigate('Activity');
    }
  }, [activityRedirects, navigation]);

  const { series, refetch: refetchSeries } = usePortfolioSeries(wallet.assets, network, !emptyWallet);
  const seriesTrend = series.length > 1 ? changeTrend(series[0] > 0 ? ((series[series.length - 1] - series[0]) / series[0]) * 100 : null) : Trend.NEUTRAL;
  const pull = usePullToRefresh(() => {
    setImageRetryKey(key => key + 1);
    return Promise.all([
      wallet.refetch(),
      collectionsQuery.refetch(),
      activityList.refetch(),
      refetchUnresolvedNftUris(queryClient, network.id),
      ...(hiddenQueried ? [hiddenBalances.refetch()] : []),
      ...(firstWallet ? [topTokens.refetch()] : [refetchSeries()]),
    ]);
  });

  const handleCopyAddress = (): void => copy(address);

  const handleOpenAccounts = (): void => navigation.navigate('Accounts');

  const handleBackUpPhrase = (): void => {
    if (reminderKeyringId) {
      navigation.navigate('BackupMethod', { keyringId: reminderKeyringId });
    }
  };

  const handleOpenSettings = (): void => navigation.navigate('Settings');

  const handleScan = (): void => navigation.navigate('QrScanner');

  const handleOpenToken = (tokenId: string): void => navigation.navigate('TokenDetails', { tokenId });

  const handleOpenCollection = (collectionId: string): void => {
    const collection = collections.data?.find(item => item.id === collectionId);

    if (collection) {
      navigation.navigate('NftCollection', { collection });
    }
  };

  const handleManageTokens = (): void => navigation.navigate('ManageTokens');

  const handleManageNfts = (): void => navigation.navigate('ManageNfts');

  const handleToggleHidden = (): void => setHiddenExpanded(value => !value);

  const handleShareCollection = (collectionId: string): void => {
    const collection = collections.data?.find(item => item.id === collectionId);
    const url = collection ? realmExplorerUrl(network, collection.packagePath) : null;

    if (url) {
      Share.share({ message: url }).catch(() => showToast('Couldn’t open the share sheet', 'error'));
    }
  };

  const handleHideCollection = (collectionId: string): void => {
    const collection = collections.data?.find(item => item.id === collectionId);

    if (account && collection) {
      nftService.setHidden(account, network, collection.packagePath, true);
      bumpRevision();
    }
  };

  const handleSend = (): void => navigation.navigate('SendRecipient');

  const handleReceive = (): void => navigation.navigate('Receive');

  const handleGetStarted = (): void => {
    Linking.openURL(ADENA_LINKS.help).catch(() => showToast('Couldn’t open the link', 'error'));
  };

  const handleOpenExploreToken = (tokenId: string): void => navigation.navigate('TokenDetails', { tokenId });

  const handleRetryNfts = (): void => {
    collectionsQuery.refetch();
  };

  return (
    <WalletHomePage
      accountName={account?.name ?? ''}
      accountAvatarColor={toAvatarColor(account)}
      accountAvatarPhoto={account ? accountPhotoService.get(account.id) : undefined}
      address={address}
      networkName={`${network.chainName} ${network.networkName}`}
      isTestnet={!network.isMainnet}
      headline={portfolio ? formatUSD(portfolio.usd) : native?.quantityLabel}
      headlineCaption={changeAmount !== null && changeRate !== null
        ? formatBalanceChange(changeAmount, changeRate)
        : portfolio?.usd === 0 ? '0.00%' : undefined}
      headlineCaptionColor={headlineTrend === Trend.POSITIVE ? 'success' : headlineTrend === Trend.NEGATIVE ? 'error' : undefined}
      headlineLoading={headlineLoading}
      headlineSeries={series}
      headlineSeriesTrend={seriesTrend}
      error={wallet.error ? toErrorMessage(wallet.error) : undefined}
      assetsLoading={assetsLoading || waitingForHoldings}
      assetPlaceholderCount={Math.min(wallet.tokens.length, MAX_PLACEHOLDER_ROWS)}
      assets={listedAssets.map(toAssetItem)}
      hiddenCount={hiddenTokens.length}
      hiddenAssets={buildAssetViews(hiddenTokens, hiddenBalances.data, undefined, hiddenBalances.isPending || hiddenBalances.isPlaceholderData).map(toAssetItem)}
      hiddenExpanded={hiddenExpanded}
      onToggleHidden={handleToggleHidden}
      emptyGuide={emptyWallet}
      onGetStarted={handleGetStarted}
      firstWallet={firstWallet}
      layoutPending={layoutPending}
      exploreTokens={topTokens.items.map(item => ({
        key: item.key,
        name: item.name,
        symbol: item.symbol,
        localIcon: item.localIcon,
        imageUrl: item.imageUrl,
        price: item.priceLabel,
        change: item.changeLabel,
        trend: item.trend,
      }))}
      exploreTokensLoading={topTokens.loading}
      onOpenExploreToken={handleOpenExploreToken}
      activity={activityList.listProps}
      collections={(collections.data ?? []).map(collection => ({
        key: collection.id,
        title: collection.name,
        imageUri: thumbnails[collection.id]?.uri,
        imageLoading: thumbnails[collection.id]?.loading ?? false,
      }))}
      nftSupported={Boolean(network.apiUrl)}
      nftLoading={collections.isPending && collections.fetchStatus !== 'idle'}
      nftError={collectionsQuery.error ? toErrorMessage(collectionsQuery.error) : undefined}
      onRetryNfts={handleRetryNfts}
      tab={tab}
      refreshing={pull.refreshing}
      imageRetryKey={imageRetryKey}
      onRefresh={pull.onRefresh}
      onTabChange={(next) => {
        setTab(next);
        setActivityRequested(false);
      }}
      onCopyAddress={handleCopyAddress}
      onOpenAccounts={handleOpenAccounts}
      onOpenSettings={handleOpenSettings}
      onScan={handleScan}
      onOpenToken={handleOpenToken}
      onOpenCollection={handleOpenCollection}
      onManageTokens={handleManageTokens}
      onManageNfts={(collectionsQuery.data?.length ?? 0) > 0 ? handleManageNfts : undefined}
      onShareCollection={handleShareCollection}
      onHideCollection={handleHideCollection}
      onSend={handleSend}
      onReceive={handleReceive}
      onBackUpPhrase={reminderActive ? handleBackUpPhrase : undefined}
      viewOnly={viewOnly}
    />
  );
};
