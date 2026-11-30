import React, { ReactElement, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useRefreshControlColors } from '../../../theme';
import { Button, Skeleton, Spinner, Text, TextColor } from '../../atoms';
import {
  ActivityList,
  ActivityListProps,
  Card,
  EmptyState,
  KeyValueRow,
  ListRow,
  PriceChart,
  RangeSelector,
  SectionLabel,
  TokenImage,
  TopBar,
} from '../../molecules';
import { AssetItemView } from '../../view-models';
import { useStyles } from './token-details.styles';

export interface TokenMarketView {
  priceLabel?: string;
  changeLabel?: string;
  changeColor: TextColor;
  chart: number[];
  // First load: price, change, chart and the sections below appear together.
  loading: boolean;
  // A range switch is loading; the previous values stay dimmed.
  updating?: boolean;
  // Shown in place of the chart when there is no price history.
  emptyLabel?: string;
  stats: { label: string; value: string }[];
  // `host` is shown under the label so the destination is visible before opening.
  links: { label: string; url: string; host?: string }[];
}

export interface TokenDetailsPageProps<R extends string> {
  asset: AssetItemView;
  about?: string;
  market: TokenMarketView;
  ranges: R[];
  range: R;
  onRangeChange: (range: R) => void;
  balanceValueLabel?: string;
  activity: ActivityListProps;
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
  onOpenLink: (url: string) => void;
  onBack: () => void;
}

const ABOUT_PREVIEW_LINES = 3;
const PRICE_LINE_HEIGHT = 44;
const CHANGE_LINE_HEIGHT = 18;
const IDENTITY_ICON_SIZE = 42;

// Layout follows the "Token details" design: price, chart, ranges, About, Stats, Links, then balance and activity.
// Buy becomes the primary footer action when the token can be bought.
export const TokenDetailsPage = <R extends string>(props: TokenDetailsPageProps<R>): ReactElement => {
  const refreshColors = useRefreshControlColors();
  const styles = useStyles();
  const [aboutExpanded, setAboutExpanded] = useState(false);
  const { asset, market } = props;

  const handlePressablePress = (): void => setAboutExpanded(value => !value);

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <TopBar title='Token details' onBack={props.onBack} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps='handled' refreshControl={<RefreshControl {...refreshColors} refreshing={props.refreshing} onRefresh={props.onRefresh} />}>
        <View style={styles.identity}>
          <TokenImage symbol={asset.symbol} localIcon={asset.localIcon} imageUrl={asset.imageUrl} size={IDENTITY_ICON_SIZE} />
          <View style={styles.names}>
            <Text variant='section' numberOfLines={1}>{asset.name}</Text>
            <Text variant='body' color='secondary' numberOfLines={1}>{asset.symbol}</Text>
          </View>
        </View>

        <View style={[styles.price, market.updating && styles.dimmed]} accessibilityState={{ busy: market.loading || market.updating }}>
          {market.loading
            ? (
                <>
                  <Skeleton width={180} height={PRICE_LINE_HEIGHT} />
                  <Skeleton width={140} height={CHANGE_LINE_HEIGHT} />
                </>
              )
            : (
                <>
                  <Text variant='display' tabular adjustsFontSizeToFit numberOfLines={1}>{market.priceLabel ?? '–'}</Text>
                  {market.changeLabel && <Text variant='meta' color={market.changeColor} tabular>{market.changeLabel}</Text>}
                </>
              )}
        </View>
        <PriceChart
          values={market.chart}
          loading={market.loading}
          updating={market.updating}
          emptyLabel={market.emptyLabel}
          accessibilityLabel={`${asset.symbol} price chart`}
        />
        <RangeSelector options={props.ranges} selected={props.range} onSelect={props.onRangeChange} />

        {props.about && (
          <View style={styles.section}>
            <Text variant='section'>{`About ${asset.name}`}</Text>
            <Text variant='body' numberOfLines={aboutExpanded ? undefined : ABOUT_PREVIEW_LINES}>{props.about}</Text>
            <Pressable accessibilityRole='button' onPress={handlePressablePress} style={styles.readMore}>
              <Text variant='button'>{aboutExpanded ? 'Show less' : 'Read more'}</Text>
            </Pressable>
          </View>
        )}

        {market.stats.length > 0 && (
          <View style={styles.section}>
            <SectionLabel label='Stats' />
            <View style={styles.rows}>
              {market.stats.map(stat => <KeyValueRow key={stat.label} label={stat.label} value={stat.value} emphasis />)}
            </View>
          </View>
        )}

        {market.links.length > 0 && (
          <View style={styles.section}>
            <SectionLabel label='Links' />
            {market.links.map((link) => {
              const handlePress = (): void => props.onOpenLink(link.url);

              return (
                <ListRow key={link.url} label={link.label} description={link.host} leadingIcon='link' onPress={handlePress} />
              );
            })}
          </View>
        )}

        <Card title='Your balance'>
          <KeyValueRow label={asset.symbol} value={asset.quantity ?? '–'} emphasis />
          {props.balanceValueLabel && <KeyValueRow label='Value' value={props.balanceValueLabel} />}
        </Card>

        <View style={styles.section}>
          <SectionLabel label='Activity' />
          <ActivityList {...props.activity} />
        </View>
      </ScrollView>
      {(props.onSend || props.onReceive || props.onBuy || props.onAdd) && (
        <View style={styles.footer}>
          {props.onSend && <Button label='Send' tone='secondary' style={styles.action} onPress={props.onSend} />}
          {props.onReceive && <Button label='Receive' tone={props.onBuy ? 'secondary' : 'primary'} style={styles.action} onPress={props.onReceive} />}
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
