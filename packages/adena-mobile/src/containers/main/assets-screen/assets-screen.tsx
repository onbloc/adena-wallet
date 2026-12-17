import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useMemo } from 'react';

import { AssetsPage } from '../../../components/pages';
import { usePreference } from '../../../hooks/use-preference';
import { usePullToRefresh } from '../../../hooks/use-pull-to-refresh';
import { useWalletAssets } from '../../../hooks/use-wallet-assets';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { buildAssetViews, filterPortfolioAssets, toAssetItem } from '../../../presenters/asset.presenter';
import { useTokenBalancesQuery } from '../../../queries/token.queries';

// Home's token list plus the tokens switched off in Manage tokens, whose balances load here.
export const AssetsScreen = ({ navigation }: NativeStackScreenProps<MainStackParamList, 'Assets'>): ReactElement => {
  const { account, network } = useWalletSnapshot();
  const wallet = useWalletAssets();
  const hideSmallBalances = usePreference('hideSmallBalances');
  const hideUnknownTokens = usePreference('hideUnknownTokens');
  const hiddenTokens = useMemo(() => wallet.allTokens.filter(token => !token.visible), [wallet.allTokens]);
  const hiddenBalances = useTokenBalancesQuery(account, network, hiddenTokens);
  const listedAssets = filterPortfolioAssets(wallet.assets, wallet.tokens, { hideSmallBalances, hideUnknownTokens });
  // Refetches the hidden balances too, which only this screen loads.
  const pull = usePullToRefresh(() => Promise.all([wallet.refetch(), hiddenBalances.refetch()]));

  const handleOpenToken = (tokenId: string): void => navigation.navigate('TokenDetails', { tokenId });

  return (
    <AssetsPage
      assets={listedAssets.map(toAssetItem)}
      assetsLoading={wallet.status === 'loading'}
      hiddenAssets={buildAssetViews(hiddenTokens, hiddenBalances.data, undefined, hiddenBalances.isPending || hiddenBalances.isPlaceholderData).map(toAssetItem)}
      refreshing={pull.refreshing}
      onRefresh={pull.onRefresh}
      onOpenToken={handleOpenToken}
      onBack={navigation.goBack}
    />
  );
};
