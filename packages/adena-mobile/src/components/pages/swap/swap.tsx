import React, { ReactElement, useEffect, useRef, useState } from 'react';
import { BackHandler, Pressable, PressableStateCallbackType, ScrollView, StyleProp, useWindowDimensions, View, ViewStyle } from 'react-native';

import { SwapAction, SwapActionState, SwapRouteView } from '../../../presenters/swap.presenter';
import { useThemeColors } from '../../../theme';
import { Button, Icon, IconButton, Spinner, Text } from '../../atoms';
import {
  EmptyState,
  FeeSelector,
  FeeSelectorProps,
  InlineAlert,
  KeypadKey,
  KeyValueRow,
  NumericKeypad,
  Screen,
  TokenImage,
  TopBar,
} from '../../molecules';
import { useStyles } from './swap.styles';
import { SwapSettingsSheet, SwapSettingsSheetProps } from './swap-settings-sheet';
import { SwapTokenSheet, SwapTokenSheetProps, SwapTokenView } from './swap-token-sheet';

export interface SwapSideView {
  token?: SwapTokenView;
  // Display amount; empty shows the placeholder.
  amount: string;
  fiatLabel?: string;
  balanceLabel?: string;
  insufficient?: boolean;
  // Estimated side waiting for a quote.
  loading?: boolean;
  // The card the keypad edits (the exact side).
  focused?: boolean;
}

export interface SwapDetailsView {
  rateLabel?: string;
  priceImpactLabel: string;
  priceImpactHigh: boolean;
  slippageLabel: string;
  // "Min. received" for exact-in, "Max. sent" for exact-out.
  limit: { label: string; value: string };
  routerFeeLabel: string;
  routes: SwapRouteView[];
  // A 1:1 wrap or unwrap: shown instead of the price, slippage, fee and route rows.
  wrap?: { label: string; value: string };
}

export interface SwapReviewView {
  // "You're swapping" / "Swap" unless a wrap or unwrap names itself.
  title?: string;
  confirmLabel?: string;
  pay: { caption: string; token: SwapTokenView; amountLabel: string; fiatLabel?: string };
  receive: { caption: string; token: SwapTokenView; amountLabel: string; fiatLabel?: string };
  // Emphasized rows stay visible; the rest open with "Show more".
  rows: { label: string; value: string; multiline?: boolean; emphasis?: boolean }[];
  warning?: string;
  fee: FeeSelectorProps;
}

export const SWAP_PERCENTS = [25, 50, 75, 100] as const;

export type SwapPercent = (typeof SWAP_PERCENTS)[number];

export interface SwapPageProps {
  onClose: () => void;
  onOpenSettings: () => void;
  // Shown instead of the form on networks without GnoSwap.
  unavailable?: { title: string; description: string };
  // Quote source at the top right, e.g. "GnoSwap".
  providerLabel?: string;
  sell: SwapSideView;
  buy: SwapSideView;
  suggestedTokens: SwapTokenView[];
  onSelectSellToken: () => void;
  onSelectBuyToken: () => void;
  onPickBuyToken: (tokenId: string) => void;
  onFocusSell: () => void;
  onFocusBuy: () => void;
  onFlip: () => void;
  details?: SwapDetailsView;
  detailsExpanded: boolean;
  onToggleDetails: () => void;
  onPercent: (percent: SwapPercent) => void;
  // Chip whose amount is being estimated (native max); every chip waits meanwhile.
  percentLoading?: SwapPercent;
  onKeyPress: (key: KeypadKey) => void;
  action: SwapActionState;
  onAction: () => void;
  error?: string;
  notice?: string;
  tokenSheet: SwapTokenSheetProps;
  settingsSheet: SwapSettingsSheetProps;
  review?: SwapReviewView;
  confirming: boolean;
  reviewError?: string;
  onConfirm: () => void;
  onCloseReview: () => void;
  // Sent but not confirmed yet; replaces the form until closed.
  pending?: { title: string; description: string };
  onClosePending?: () => void;
}

// iPhone SE-class heights get shorter keypad rows so cards, chips, keypad and button still fit.
const COMPACT_HEIGHT = 700;
const COMPACT_KEY_HEIGHT = 44;
const QUICK_PERCENTS = SWAP_PERCENTS.filter(percent => percent !== 100);

// Android back steps out of the review or pending view instead of closing the modal.
const useHardwareBack = (handler: () => void): void => {
  const handlerRef = useRef(handler);

  useEffect(() => {
    handlerRef.current = handler;
  });

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      handlerRef.current();
      return true;
    });

    return (): void => subscription.remove();
  }, []);
};

interface PercentChipProps {
  percent: SwapPercent;
  loading: boolean;
  disabled: boolean;
  onPress: (percent: SwapPercent) => void;
}

const PercentChip = ({ percent, loading, disabled, onPress }: PercentChipProps): ReactElement => {
  const styles = useStyles();
  const label = `${percent}%`;
  const inactive = disabled || loading;
  const stylePressable = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [
    styles.percentChip,
    disabled && styles.percentChipDisabled,
    pressed && !inactive && styles.percentChipPressed,
  ];

  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy: loading }}
      disabled={inactive}
      onPress={() => onPress(percent)}
      style={stylePressable}
    >
      {loading ? <Spinner size={16} /> : <Text variant='meta' color={disabled ? 'disabled' : 'primary'}>{label}</Text>}
    </Pressable>
  );
};

const balanceText = (side: SwapSideView): string => (side.token ? `${side.balanceLabel} ${side.token.symbol}` : side.balanceLabel ?? '');

// In-card Max link (the 100% share).
const MaxButton = ({ loading, disabled, onPress }: { loading: boolean; disabled: boolean; onPress: () => void }): ReactElement => {
  const styles = useStyles();
  const inactive = disabled || loading;
  const stylePressable = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.max, pressed && !inactive && styles.maxPressed];

  return (
    <Pressable accessibilityRole='button' accessibilityLabel='Max' accessibilityState={{ disabled, busy: loading }} disabled={inactive} onPress={onPress} style={stylePressable}>
      {loading ? <Spinner size={14} /> : <Text variant='meta' color={disabled ? 'disabled' : 'primary'}>Max</Text>}
    </Pressable>
  );
};

const TokenPill = ({ token, onPress, label, testID }: { token?: SwapTokenView; onPress: () => void; label: string; testID?: string }): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const stylePressable = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.tokenPill, !token && styles.tokenPillEmpty, pressed && styles.tokenPillPressed];

  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={token ? `${label}, ${token.symbol}` : 'Select token'}
      onPress={onPress}
      style={stylePressable}
      testID={testID}
    >
      <Text variant='row' numberOfLines={1} adjustsFontSizeToFit={!token} style={[styles.tokenPillLabel, !token && styles.tokenPillPlaceholder]}>{token?.symbol ?? 'Select token'}</Text>
      <Icon name='chevronDown' size={16} color={colors.icon.primary} />
    </Pressable>
  );
};

// Tapping the amount makes this card the one the keypad edits; the focused card shows a caret.
const AmountField = ({ side, label, onFocus, testID }: { side: SwapSideView; label: string; onFocus: () => void; testID?: string }): ReactElement => {
  const styles = useStyles();

  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={`${label} amount`}
      accessibilityValue={{ text: side.amount || '0' }}
      accessibilityState={{ selected: Boolean(side.focused), busy: Boolean(side.loading) }}
      onPress={onFocus}
      style={styles.amountField}
      testID={testID}
    >
      <Text
        variant='display'
        tabular
        numberOfLines={1}
        adjustsFontSizeToFit
        style={[styles.amount, (!side.amount || side.loading) && styles.amountPlaceholder]}
      >
        {side.amount || '0'}
      </Text>
      {side.focused && <View style={styles.caret} />}
    </Pressable>
  );
};

interface SellCardProps {
  side: SwapSideView;
  onSelect: () => void;
  onFocus: () => void;
  maxLoading: boolean;
  maxDisabled: boolean;
  onMax: () => void;
}

const SellCard = ({ side, onSelect, onFocus, maxLoading, maxDisabled, onMax }: SellCardProps): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.card} testID='swap-sell'>
      <TokenPill token={side.token} onPress={onSelect} label='Token to sell' />
      <AmountField side={side} label='Sell' onFocus={onFocus} testID='swap-sell-amount' />
      <Text variant='meta' color='secondary' tabular numberOfLines={1}>{side.fiatLabel ?? ' '}</Text>
      <View style={styles.cardFooter}>
        {side.balanceLabel !== undefined
          ? (
              <Text
                variant='meta'
                color={side.insufficient ? 'error' : 'secondary'}
                tabular
                numberOfLines={1}
                adjustsFontSizeToFit
                accessibilityLabel={`Balance ${side.balanceLabel}`}
                style={styles.cardMeta}
                testID='swap-sell-balance'
              >
                {balanceText(side)}
              </Text>
            )
          : <View />}
        {side.token && <MaxButton loading={maxLoading} disabled={maxDisabled} onPress={onMax} />}
      </View>
    </View>
  );
};

interface BuyCardProps {
  side: SwapSideView;
  suggestions: SwapTokenView[];
  onSelect: () => void;
  onPick: (id: string) => void;
  onFocus: () => void;
}

const BuyCard = ({ side, suggestions, onSelect, onPick, onFocus }: BuyCardProps): ReactElement => {
  const styles = useStyles();
  const stylePressable = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.suggestion, pressed && styles.suggestionPressed];

  if (!side.token) {
    return (
      <View style={styles.card} testID='swap-buy'>
        <TokenPill onPress={onSelect} label='Token to buy' testID='swap-select-buy' />
        <AmountField side={side} label='Buy' onFocus={onFocus} />
        <View style={styles.cardFooter}>
          <View style={styles.suggestions}>
            {suggestions.map(token => (
              <Pressable key={token.id} accessibilityRole='button' accessibilityLabel={`Buy ${token.symbol}`} onPress={() => onPick(token.id)} style={stylePressable}>
                <TokenImage symbol={token.symbol} localIcon={token.localIcon} imageUrl={token.imageUrl} size={24} />
              </Pressable>
            ))}
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.card} testID='swap-buy'>
      <TokenPill token={side.token} onPress={onSelect} label='Token to buy' />
      <AmountField side={side} label='Buy' onFocus={onFocus} testID='swap-buy-amount' />
      <Text variant='meta' color='secondary' tabular numberOfLines={1}>{side.fiatLabel ?? ' '}</Text>
      <View style={styles.cardFooter}>
        {side.balanceLabel !== undefined && (
          <Text variant='meta' color='secondary' tabular numberOfLines={1} adjustsFontSizeToFit accessibilityLabel={`Balance ${side.balanceLabel}`} style={styles.cardMeta}>{balanceText(side)}</Text>
        )}
      </View>
    </View>
  );
};

const RouteList = ({ routes }: { routes: SwapRouteView[] }): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();

  return (
    <View style={styles.details}>
      {routes.map(route => (
        <View key={route.key} style={styles.route} accessibilityLabel={`${route.share} via ${route.steps.map(step => step.symbol).join(', ')}`}>
          <Text variant='meta' tabular>{route.share}</Text>
          {route.steps.map((step, index) => (
            <View key={`${route.key}>${step.symbol}:${step.fee ?? ''}`} style={styles.routeStep}>
              {index > 0 && <Icon name='chevronRight' size={14} color={colors.icon.secondary} />}
              {step.fee && <Text variant='meta' color='secondary'>{`(${step.fee})`}</Text>}
              <Text variant='meta'>{step.symbol}</Text>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
};

const Details = ({ details, expanded, onToggle }: { details: SwapDetailsView; expanded: boolean; onToggle: () => void }): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();

  return (
    <View>
      <Pressable accessibilityRole='button' accessibilityState={{ expanded }} onPress={onToggle} style={styles.detailsHeader} testID='swap-details-toggle'>
        <Text variant='meta' color='secondary' tabular style={styles.detailsRate} numberOfLines={1}>{details.rateLabel ?? 'Quote'}</Text>
        <Icon name={expanded ? 'chevronUp' : 'chevronDown'} size={16} color={colors.icon.secondary} />
      </Pressable>
      {expanded && (
        <View style={styles.details}>
          {details.wrap
            ? <KeyValueRow label={details.wrap.label} value={details.wrap.value} />
            : (
                <>
                  <KeyValueRow label='Price impact' value={details.priceImpactLabel} emphasis={details.priceImpactHigh} />
                  <KeyValueRow label='Max. slippage' value={details.slippageLabel} />
                  <KeyValueRow label={details.limit.label} value={details.limit.value} />
                  <KeyValueRow label='Router fee' value={details.routerFeeLabel} />
                  <Text variant='meta' color='secondary'>Route</Text>
                  <RouteList routes={details.routes} />
                </>
              )}
        </View>
      )}
    </View>
  );
};

const ReviewSide = ({ side }: { side: SwapReviewView['pay'] }): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.reviewSide}>
      <Text variant='meta' color='secondary'>{side.caption}</Text>
      <Text variant='title' tabular selectable style={styles.reviewAmount}>{side.amountLabel}</Text>
      {side.fiatLabel && <Text variant='meta' color='secondary' tabular>{side.fiatLabel}</Text>}
    </View>
  );
};

interface SwapReviewProps {
  review: SwapReviewView;
  confirming: boolean;
  error?: string;
  onConfirm: () => void;
  onBack: () => void;
}

// "You're swapping": both amounts, the key limit, Show more for the rest and the fee tiers, then Swap.
const SwapReview = ({ review, confirming, error, onConfirm, onBack }: SwapReviewProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const [expanded, setExpanded] = useState(false);
  const feeLabel = review.fee.options.find(option => option.tier === review.fee.selected)?.feeLabel;
  const shownRows = expanded ? review.rows : review.rows.filter(row => row.emphasis);

  useHardwareBack(() => {
    if (!confirming) {
      onBack();
    }
  });

  return (
    <Screen
      header={<TopBar onBack={confirming ? undefined : onBack} />}
      footer={(
        <Button
          label={review.confirmLabel ?? 'Swap'}
          loadingLabel='Broadcasting…'
          loading={confirming}
          disabled={review.fee.tooLow}
          onPress={onConfirm}
          testID='review-confirm'
        />
      )}
      testID='swap-review'
    >
      <Text variant='largeTitle' accessibilityRole='header' style={styles.reviewTitle}>{review.title ?? 'You’re swapping'}</Text>
      <View style={styles.reviewAmounts}>
        <ReviewSide side={review.pay} />
        <Icon name='receive' size={22} color={colors.icon.primary} />
        <ReviewSide side={review.receive} />
      </View>
      <Pressable accessibilityRole='button' accessibilityState={{ expanded }} onPress={() => setExpanded(value => !value)} style={styles.showMore} testID='swap-review-more'>
        <Text variant='meta' color='secondary'>{expanded ? 'Show less' : 'Show more'}</Text>
        <Icon name={expanded ? 'chevronUp' : 'chevronDown'} size={16} color={colors.icon.primary} />
      </Pressable>
      <View style={styles.details}>
        {shownRows.map(row => <KeyValueRow key={row.label} label={row.label} value={row.value} multiline={row.multiline} emphasis={row.emphasis} />)}
      </View>
      {expanded && <FeeSelector {...review.fee} />}
      <View style={styles.networkCost}>
        <Icon name='info' size={20} color={colors.icon.primary} />
        <Text variant='row' style={styles.networkCostLabel}>Network cost</Text>
        <Text variant='meta' color='secondary' tabular>{feeLabel ?? '—'}</Text>
      </View>
      {review.warning && <InlineAlert tone='warning' title={review.warning} />}
      {error && <InlineAlert tone='error' title='Transaction failed' description={error} />}
    </Screen>
  );
};

const SwapPending = ({ pending, notice, onClose }: { pending: { title: string; description: string }; notice?: string; onClose: () => void }): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();

  useHardwareBack(onClose);

  return (
    <Screen
      header={<TopBar title='Swap' variant='large' />}
      footer={<Button label='Close' onPress={onClose} testID='swap-pending-close' />}
      testID='swap-pending'
    >
      <View style={styles.pendingBody}>
        <View style={styles.pendingIcon}>
          <Icon name='tokenSwap' size={28} color={colors.icon.primary} />
        </View>
        <Text variant='largeTitle' accessibilityRole='header'>{pending.title}</Text>
        <Text variant='body' color='secondary'>{pending.description}</Text>
        {notice && <InlineAlert tone='warning' title={notice} />}
      </View>
    </Screen>
  );
};

export const SwapPage = (props: SwapPageProps): ReactElement => {
  const styles = useStyles();
  const { height } = useWindowDimensions();
  const colors = useThemeColors();
  const flipStyle = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.flip, pressed && styles.flipPressed];
  const closeButton = <IconButton icon='close' accessibilityLabel='Close' onPress={props.onClose} />;
  const header = (
    <TopBar
      title='Swap'
      variant='large'
      trailing={props.unavailable
        ? closeButton
        : (
            <View style={styles.headerActions}>
              {props.providerLabel && <Text variant='meta' color='secondary' testID='swap-provider'>{props.providerLabel}</Text>}
              <IconButton icon='settings' accessibilityLabel='Swap settings' onPress={props.onOpenSettings} testID='swap-settings' />
              {closeButton}
            </View>
          )}
    />
  );

  if (props.unavailable) {
    return (
      <Screen header={header}>
        <EmptyState title={props.unavailable.title} description={props.unavailable.description} actionLabel='Close' onAction={props.onClose} />
      </Screen>
    );
  }

  if (props.pending) {
    return <SwapPending pending={props.pending} notice={props.notice} onClose={props.onClosePending ?? props.onClose} />;
  }

  if (props.review) {
    return <SwapReview review={props.review} confirming={props.confirming} error={props.reviewError} onConfirm={props.onConfirm} onBack={props.onCloseReview} />;
  }

  const percentDisabled = (percent: SwapPercent): boolean =>
    !props.sell.token || props.sell.balanceLabel === undefined || (props.percentLoading !== undefined && props.percentLoading !== percent);

  return (
    <Screen
      scrollable={false}
      header={header}
      footer={(
        <Button
          label={props.action.label}
          loadingLabel={props.action.action === SwapAction.REVIEW ? 'Preparing…' : props.action.label}
          disabled={props.action.disabled}
          loading={props.action.loading}
          onPress={props.onAction}
          testID='swap-action'
        />
      )}
    >
      <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent} keyboardShouldPersistTaps='handled'>
        <View style={styles.captions}>
          <Text variant='tab' color='secondary' style={styles.caption}>YOU PAY</Text>
          <Text variant='tab' color='secondary' style={styles.caption}>YOU RECEIVE</Text>
        </View>
        <View style={styles.cards}>
          <SellCard
            side={props.sell}
            onSelect={props.onSelectSellToken}
            onFocus={props.onFocusSell}
            maxLoading={props.percentLoading === 100}
            maxDisabled={percentDisabled(100)}
            onMax={() => props.onPercent(100)}
          />
          <BuyCard side={props.buy} suggestions={props.suggestedTokens} onSelect={props.onSelectBuyToken} onPick={props.onPickBuyToken} onFocus={props.onFocusBuy} />
          <View style={styles.flipWrap} pointerEvents='box-none'>
            <Pressable accessibilityRole='button' accessibilityLabel='Switch tokens' onPress={props.onFlip} style={flipStyle} testID='swap-flip'>
              <View style={styles.flipIcon}>
                <Icon name='arrowDown' size={18} color={colors.icon.primary} />
              </View>
            </Pressable>
          </View>
        </View>
        {props.details && <Details details={props.details} expanded={props.detailsExpanded} onToggle={props.onToggleDetails} />}
      </ScrollView>
      <View style={styles.dock}>
        {/* Kept out of the scrolling body, which a long pair can fill, so a failure is never hidden. */}
        {props.error && <InlineAlert tone='error' title={props.error} />}
        {props.notice && <InlineAlert tone='warning' title={props.notice} />}
        <View style={styles.chips}>
          {QUICK_PERCENTS.map(percent => (
            <PercentChip
              key={percent}
              percent={percent}
              loading={props.percentLoading === percent}
              disabled={percentDisabled(percent)}
              onPress={props.onPercent}
            />
          ))}
        </View>
        <NumericKeypad onKeyPress={props.onKeyPress} keyHeight={height < COMPACT_HEIGHT ? COMPACT_KEY_HEIGHT : undefined} />
      </View>
      <SwapTokenSheet {...props.tokenSheet} />
      <SwapSettingsSheet {...props.settingsSheet} />
    </Screen>
  );
};
