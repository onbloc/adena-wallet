import React, { ReactElement } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useRefreshControlColors } from '../../../theme';
import { Button, IconButton, Skeleton, Spinner, Text, TextColor } from '../../atoms';
import { EmptyState, PopoverMenu, PopoverMenuItem, PriceChart, RangeSelector, TokenImage, TopBar } from '../../molecules';
import { AssetItemView, Trend } from '../../view-models';
import { useStyles } from './token-details.styles';

export interface TokenMarketView {
  priceLabel?: string;
  // The period's change, e.g. "+0.41%", tinted by `changeColor`.
  changeLabel?: string;
  changeColor: TextColor;
  chart: number[];
  // First load: price, change, chart and About appear together.
  loading: boolean;
  // A range switch is loading; the previous values stay dimmed.
  updating?: boolean;
  // Shown in place of the chart when there is no price history.
  emptyLabel?: string;
}

export interface TokenDetailsPageProps<R extends string> {
  asset: AssetItemView;
  about?: string;
  market: TokenMarketView;
  ranges: R[];
  range: R;
  onRangeChange: (range: R) => void;
  balanceValueLabel?: string;
  refreshing: boolean;
  onRefresh: () => void;
  // Send and Receive are hidden for tokens the wallet does not list.
  onSend?: () => void;
  onReceive?: () => void;
  // Shown as the primary action when the token can be bought with fiat.
  onBuy?: () => void;
  // Offered for registry tokens the wallet does not list yet.
  onAdd?: () => void;
  adding?: boolean;
  // "…" menu Share item; omitted when the app has no link for the token.
  onShare?: () => void;
  // "…" menu: Hide token while listed, Unhide token once hidden; omitted for tokens that cannot be hidden.
  hidden?: boolean;
  onToggleHidden?: () => void;
  // Star next to the token name; omitted when the token cannot be starred.
  favorite?: boolean;
  onToggleFavorite?: () => void;
  onBack: () => void;
}

const PRICE_LINE_HEIGHT = 44;
const CHANGE_LINE_HEIGHT = 18;
const IDENTITY_ICON_SIZE = 36;

// Name, price, balance, change, chart and ranges, then the full About text.
export const TokenDetailsPage = <R extends string>(props: TokenDetailsPageProps<R>): ReactElement => {
  const refreshColors = useRefreshControlColors();
  const styles = useStyles();
  const { asset, market } = props;

  const menuItems: PopoverMenuItem[] = [
    ...(props.onSend ? [{ key: 'send', label: 'Send', onPress: props.onSend, testID: 'token-menu-send' }] : []),
    ...(props.onShare ? [{ key: 'share', label: 'Share', onPress: props.onShare, testID: 'token-menu-share' }] : []),
    ...(props.onToggleHidden
      ? [props.hidden
          ? { key: 'unhide', label: 'Unhide token', onPress: props.onToggleHidden, testID: 'token-menu-unhide' }
          : { key: 'hide', label: 'Hide token', icon: 'eye' as const, destructive: true, onPress: props.onToggleHidden, testID: 'token-menu-hide' }]
      : []),
  ];

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <TopBar onBack={props.onBack} trailing={menuItems.length > 0 && <PopoverMenu items={menuItems} testID='token-menu' />} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps='handled' refreshControl={<RefreshControl {...refreshColors} refreshing={props.refreshing} onRefresh={props.onRefresh} />}>
        <View style={[styles.head, market.updating && styles.dimmed]} accessibilityState={{ busy: market.loading || market.updating }}>
          <View style={styles.identity}>
            <TokenImage symbol={asset.symbol} localIcon={asset.localIcon} imageUrl={asset.imageUrl} size={IDENTITY_ICON_SIZE} />
            <Text variant='title' numberOfLines={1} accessibilityRole='header' style={styles.name}>{asset.name}</Text>
            {props.onToggleFavorite && (
              <IconButton
                icon={props.favorite ? 'starFilled' : 'star'}
                accessibilityLabel={props.favorite ? 'Remove from favorites' : 'Add to favorites'}
                onPress={props.onToggleFavorite}
                testID='token-favorite'
              />
            )}
          </View>
          {market.loading
            ? <Skeleton width={180} height={PRICE_LINE_HEIGHT} />
            : <Text variant='display' tabular adjustsFontSizeToFit numberOfLines={1}>{market.priceLabel ?? '–'}</Text>}
        </View>

        <View style={styles.balance}>
          <View style={styles.balanceTexts}>
            <Text variant='row'>Your balance</Text>
            <Text variant='meta' color='secondary' tabular numberOfLines={1}>{asset.quantity ?? '–'}</Text>
          </View>
          {props.balanceValueLabel && <Text variant='meta' color='secondary' tabular>{props.balanceValueLabel}</Text>}
        </View>

        <View style={[styles.change, market.updating && styles.dimmed]}>
          {market.loading
            ? <Skeleton width={140} height={CHANGE_LINE_HEIGHT} />
            : market.changeLabel && <Text variant='meta' color={market.changeColor} tabular>{market.changeLabel}</Text>}
        </View>
        <PriceChart
          values={market.chart}
          loading={market.loading}
          updating={market.updating}
          emptyLabel={market.emptyLabel}
          trend={market.changeColor === 'success' ? Trend.POSITIVE : market.changeColor === 'error' ? Trend.NEGATIVE : Trend.NEUTRAL}
          accessibilityLabel={`${asset.symbol} price chart`}
        />
        <RangeSelector variant='text' options={props.ranges} selected={props.range} onSelect={props.onRangeChange} />

        {props.about && (
          <View style={styles.section}>
            <Text variant='meta' color='secondary'>{`About ${asset.name}`}</Text>
            <Text variant='body'>{props.about}</Text>
          </View>
        )}
      </ScrollView>
      {(props.onSend || props.onReceive || props.onBuy || props.onAdd) && (
        <View style={styles.footer}>
          {props.onSend && <Button label='Send' style={styles.action} onPress={props.onSend} testID='token-send' />}
          {props.onReceive && <Button label='Receive' style={styles.action} onPress={props.onReceive} testID='token-receive' />}
          {props.onBuy && <Button label='Buy' style={styles.action} onPress={props.onBuy} testID='token-buy' />}
          {props.onAdd && (
            <Button label='Add to wallet' loading={props.adding} loadingLabel='Adding…' style={styles.action} onPress={props.onAdd} testID='token-add' />
          )}
        </View>
      )}
    </SafeAreaView>
  );
};

export interface TokenDetailsUnavailablePageProps {
  // `true` while the token list is still loading; otherwise the token is not on this network.
  loading: boolean;
  onBack: () => void;
}

export const TokenDetailsUnavailablePage = ({ loading, onBack }: TokenDetailsUnavailablePageProps): ReactElement => {
  const styles = useStyles();

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <TopBar title='Token details' onBack={onBack} />
      <View style={styles.content}>
        {loading
          ? <View style={styles.unavailable} accessibilityLabel='Loading token'><Spinner /></View>
          : <EmptyState title='Token not found' description='This token isn’t available on the current network.' actionLabel='Go back' onAction={onBack} />}
      </View>
    </SafeAreaView>
  );
};
