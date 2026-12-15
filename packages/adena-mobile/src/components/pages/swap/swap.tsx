import React, { ReactElement, useEffect, useRef, useState } from 'react';
import { BackHandler, Pressable, PressableStateCallbackType, ScrollView, StyleProp, useWindowDimensions, View, ViewStyle } from 'react-native';

import { useScreenReaderEnabled } from '../../../hooks/use-screen-reader-enabled';
import { SwapAction, SwapActionState } from '../../../presenters/swap.presenter';
import { useThemeColors } from '../../../theme';
import { Button, Icon, IconButton, Spinner, Text } from '../../atoms';
import { EmptyState, FeeSelector, FeeSelectorProps, InlineAlert, KeypadKey, KeyValueRow, NumericKeypad, Screen, TopBar } from '../../molecules';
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

export interface SwapReviewView {
  // "You're swapping" / "Swap" unless a wrap or unwrap names itself.
  title?: string;
  confirmLabel?: string;
  // The caption is read out with the amount only, e.g. "You pay (max)".
  pay: { caption: string; token: SwapTokenView; amountLabel: string; fiatLabel?: string };
  receive: { caption: string; token: SwapTokenView; amountLabel: string; fiatLabel?: string };
  // Shown with the fee selector under "Show more".
  rows: { label: string; value: string; multiline?: boolean; emphasis?: boolean }[];
  // The selected tier's fee, e.g. "<$0.01" or "0.0105 GNOT".
  networkFeeLabel?: string;
  warning?: string;
  fee: FeeSelectorProps;
}

export interface SwapPageProps {
  // Chat proposals lock the pair and exact input but still use the native review.
  readOnly?: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
  // Shown instead of the form on networks without GnoSwap.
  unavailable?: { title: string; description: string };
  // Quote source at the top right, e.g. "GnoSwap".
  providerLabel?: string;
  sell: SwapSideView;
  buy: SwapSideView;
  onSelectSellToken: () => void;
  onSelectBuyToken: () => void;
  onFocusSell: () => void;
  onFocusBuy: () => void;
  onFlip: () => void;
  // Estimated fee of the quoted swap, e.g. "<$0.01".
  networkFeeLabel?: string;
  onMax: () => void;
  // The native max is being estimated.
  maxLoading?: boolean;
  onKeyPress: (key: KeypadKey) => void;
  action: SwapActionState;
  onAction: () => void;
  error?: string;
  notice?: string;
  tokenSheet: SwapTokenSheetProps;
  settingsSheet: SwapSettingsSheetProps;
  review?: SwapReviewView;
  confirming: boolean;
  confirmDisabled?: boolean;
  reviewError?: string;
  onConfirm: () => void;
  onCloseReview: () => void;
  // Sent but not confirmed yet; replaces the form until closed.
  pending?: { title: string; description: string };
  onClosePending?: () => void;
}

// iPhone SE-class heights get shorter keypad rows so cards, keypad and button still fit.
const COMPACT_HEIGHT = 700;
const COMPACT_KEY_HEIGHT = 44;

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

// Keeps the receive balance in line with the pay balance, which sits left of Max.
const MaxSpacer = (): ReactElement => {
  const styles = useStyles();

  return (
    <View style={[styles.max, styles.maxSpacer]} accessibilityElementsHidden importantForAccessibility='no-hide-descendants'>
      <Text variant='meta'>Max</Text>
    </View>
  );
};

const TokenPill = ({ token, onPress, label, testID }: { token?: SwapTokenView; onPress?: () => void; label: string; testID?: string }): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const stylePressable = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.tokenPill, pressed && styles.tokenPillPressed];

  if (!onPress) {
    return (
      <View style={styles.tokenPill}>
        <Text variant='row' numberOfLines={1} style={styles.tokenPillLabel}>{token?.symbol ?? '—'}</Text>
      </View>
    );
  }

  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={token ? `${label}, ${token.symbol}` : 'Select token'}
      onPress={onPress}
      style={stylePressable}
      testID={testID}
    >
      <Text variant='row' numberOfLines={1} style={styles.tokenPillLabel}>{token?.symbol ?? 'Select token'}</Text>
      <Icon name='chevronDown' size={16} color={colors.icon.primary} />
    </Pressable>
  );
};

// Tapping the amount makes this card the one the keypad edits; a caret marks it once something is typed.
const AmountField = ({ side, label, onFocus, testID }: { side: SwapSideView; label: string; onFocus?: () => void; testID?: string }): ReactElement => {
  const styles = useStyles();
  const amount = (
    <Text
      variant='display'
      tabular
      numberOfLines={1}
      adjustsFontSizeToFit
      // The typed card keeps a dark 0 as designed; an empty estimate stays grey so it never reads as "receive 0".
      style={[styles.amount, (side.loading || (!side.amount && !side.focused)) && styles.amountLoading]}
    >
      {side.amount || '0'}
    </Text>
  );

  if (!onFocus) {
    return <View style={styles.amountField} testID={testID}>{amount}</View>;
  }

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
      {amount}
      {side.focused && side.amount !== '' && <View style={styles.caret} />}
    </Pressable>
  );
};

interface SwapCardProps {
  caption: string;
  side: SwapSideView;
  // "Sell" or "Buy", for the amount field's label.
  label: string;
  onSelect?: () => void;
  onFocus?: () => void;
  testID: string;
  selectTestID?: string;
  // Sell side only.
  max?: { loading: boolean; disabled: boolean; onPress: () => void };
}

// Caption above a borderless card: amount with the token on the right, then fiat and balance.
const SwapCard = ({ caption, side, label, onSelect, onFocus, testID, selectTestID, max }: SwapCardProps): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.cardGroup}>
      <Text variant='tab' color='secondary' style={styles.caption}>{caption}</Text>
      <View style={styles.card} testID={testID}>
        <View style={styles.cardMain}>
          <AmountField side={side} label={label} onFocus={onFocus} testID={side.token ? `${testID}-amount` : undefined} />
          <TokenPill token={side.token} onPress={onSelect} label={`Token to ${label.toLowerCase()}`} testID={side.token ? undefined : selectTestID} />
        </View>
        <View style={styles.cardFooter}>
          <Text variant='meta' color='secondary' tabular numberOfLines={1} style={styles.cardMeta}>{side.fiatLabel ?? ' '}</Text>
          <View style={styles.cardBalance}>
            {side.balanceLabel !== undefined && (
              <Text
                variant='meta'
                color={side.insufficient ? 'error' : 'secondary'}
                tabular
                numberOfLines={1}
                adjustsFontSizeToFit
                accessibilityLabel={`Balance ${side.balanceLabel}`}
                style={styles.cardMeta}
                testID={`${testID}-balance`}
              >
                {balanceText(side)}
              </Text>
            )}
            {max && side.token
              ? <MaxButton loading={max.loading} disabled={max.disabled} onPress={max.onPress} />
              : side.balanceLabel !== undefined && <MaxSpacer />}
          </View>
        </View>
      </View>
    </View>
  );
};

// "You pay (max)" → "Max": the qualifier is drawn, as the amount alone would read as exact.
const captionQualifier = (caption: string): string | undefined => {
  const qualifier = /\(([^)]+)\)/.exec(caption)?.[1];

  return qualifier ? qualifier.charAt(0).toUpperCase() + qualifier.slice(1) : undefined;
};

const ReviewSide = ({ side }: { side: SwapReviewView['pay'] }): ReactElement => {
  const styles = useStyles();
  const qualifier = captionQualifier(side.caption);

  return (
    <View style={styles.reviewSide} accessible accessibilityLabel={`${side.caption}, ${side.amountLabel}${side.fiatLabel ? `, ${side.fiatLabel}` : ''}`}>
      <Text variant='display' tabular selectable style={styles.reviewAmount}>{side.amountLabel}</Text>
      {(side.fiatLabel || qualifier) && (
        <Text variant='body' color='secondary' tabular>{[side.fiatLabel, qualifier].filter(Boolean).join(' · ')}</Text>
      )}
    </View>
  );
};

interface SwapReviewProps {
  review: SwapReviewView;
  confirming: boolean;
  confirmDisabled?: boolean;
  error?: string;
  onConfirm: () => void;
  onBack: () => void;
}

// "You're swapping": both amounts, the key limit and the network fee; Show more adds the rest and the fee tiers.
const SwapReview = ({ review, confirming, confirmDisabled, error, onConfirm, onBack }: SwapReviewProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const [expanded, setExpanded] = useState(false);
  // The minimum received / maximum sent protects the swap, so it never hides behind Show more.
  const shownRows = expanded ? review.rows : review.rows.filter(row => row.emphasis);
  const feeLabel = review.networkFeeLabel ?? review.fee.options.find(option => option.tier === review.fee.selected)?.feeLabel;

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
          disabled={review.fee.tooLow || confirmDisabled}
          onPress={onConfirm}
          testID='review-confirm'
        />
      )}
      testID='swap-review'
    >
      <Text variant='largeTitle' accessibilityRole='header' style={styles.reviewTitle}>{review.title ?? 'You’re swapping'}</Text>
      <View style={styles.reviewAmounts}>
        <ReviewSide side={review.pay} />
        <Icon name='arrowDown' size={22} color={colors.icon.primary} />
        <ReviewSide side={review.receive} />
      </View>
      <Pressable accessibilityRole='button' accessibilityState={{ expanded }} onPress={() => setExpanded(value => !value)} style={styles.showMore} testID='swap-review-more'>
        <Text variant='meta' color='secondary'>{expanded ? 'Show less' : 'Show more'}</Text>
        <Icon name={expanded ? 'chevronUp' : 'chevronDown'} size={16} color={colors.icon.primary} />
      </Pressable>
      <View style={styles.networkFee} testID='swap-review-network-fee'>
        <Icon name='info' size={20} color={colors.icon.primary} />
        <Text variant='row' style={styles.networkFeeLabel}>Network fee</Text>
        <Text variant='meta' color='secondary' tabular>{feeLabel ?? '—'}</Text>
      </View>
      {shownRows.length > 0 && (
        <View style={styles.details}>
          {shownRows.map(row => <KeyValueRow key={row.label} label={row.label} value={row.value} multiline={row.multiline} emphasis={row.emphasis} />)}
        </View>
      )}
      {expanded && <FeeSelector {...review.fee} />}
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
          <Icon name='tokenSwap' size={32} color={colors.icon.primary} />
        </View>
        <Text variant='largeTitle' accessibilityRole='header'>{pending.title}</Text>
        <Text variant='body' color='secondary' style={styles.pendingDescription}>{pending.description}</Text>
        {notice && <InlineAlert tone='warning' title={notice} />}
      </View>
    </Screen>
  );
};

export const SwapPage = (props: SwapPageProps): ReactElement => {
  const styles = useStyles();
  const { height } = useWindowDimensions();
  const colors = useThemeColors();
  const flipStyle = (pressed: boolean): StyleProp<ViewStyle> => [styles.flip, pressed && styles.flipPressed];
  // Keep a visible return path for Chat proposals and screen reader users.
  const screenReader = useScreenReaderEnabled();
  const closeButton = (screenReader || props.readOnly) && <IconButton icon='close' accessibilityLabel='Close' onPress={props.onClose} testID='swap-close' />;
  const header = (
    <TopBar
      title='Swap'
      variant='large'
      trailing={props.unavailable
        ? closeButton || undefined
        : (
            <View style={styles.headerActions}>
              {props.providerLabel && <Text variant='meta' color='secondary' testID='swap-provider'>{props.providerLabel}</Text>}
              {!props.readOnly && <IconButton icon='settings' accessibilityLabel='Swap settings' onPress={props.onOpenSettings} testID='swap-settings' />}
              {closeButton}
            </View>
          )}
    />
  );

  if (props.unavailable) {
    return (
      <View style={styles.escapeRoot} onAccessibilityEscape={props.onClose} testID='swap-screen'>
        <Screen header={header}>
          <EmptyState title={props.unavailable.title} description={props.unavailable.description} actionLabel='Close' onAction={props.onClose} />
        </Screen>
      </View>
    );
  }

  if (props.pending) {
    return <SwapPending pending={props.pending} notice={props.notice} onClose={props.onClosePending ?? props.onClose} />;
  }

  if (props.review) {
    return <SwapReview review={props.review} confirming={props.confirming} confirmDisabled={props.confirmDisabled} error={props.reviewError} onConfirm={props.onConfirm} onBack={props.onCloseReview} />;
  }

  return (
    <View style={styles.escapeRoot} onAccessibilityEscape={props.onClose} testID='swap-screen'>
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
          <View>
            <SwapCard
              caption='YOU PAY'
              side={props.sell}
              label='Sell'
              onSelect={props.readOnly ? undefined : props.onSelectSellToken}
              onFocus={props.readOnly ? undefined : props.onFocusSell}
              testID='swap-sell'
              max={props.readOnly ? undefined : { loading: Boolean(props.maxLoading), disabled: props.sell.balanceLabel === undefined, onPress: props.onMax }}
            />
            <View style={styles.flipRow}>
              {props.readOnly
                ? <Icon name='arrowDown' size={20} color={colors.icon.primary} />
                : (
                    <Pressable
                      accessibilityRole='button'
                      accessibilityLabel='Switch tokens'
                      onPress={props.onFlip}
                      style={styles.flipTouch}
                      hitSlop={{ left: 8, right: 8 }}
                      testID='swap-flip'
                    >
                      {({ pressed }) => (
                        <View style={flipStyle(pressed)}>
                          <Icon name='arrowDown' size={20} color={colors.icon.primary} />
                        </View>
                      )}
                    </Pressable>
                  )}
            </View>
            <SwapCard
              caption='YOU RECEIVE'
              side={props.buy}
              label='Buy'
              onSelect={props.readOnly ? undefined : props.onSelectBuyToken}
              onFocus={props.readOnly ? undefined : props.onFocusBuy}
              testID='swap-buy'
              selectTestID='swap-select-buy'
            />
          </View>
          <View style={styles.networkFeeLine} testID='swap-network-fee'>
            {props.networkFeeLabel && (
              <>
                <Text variant='meta' color='secondary'>Network fee</Text>
                <Text variant='meta' color='secondary' tabular>{props.networkFeeLabel}</Text>
              </>
            )}
          </View>
        </ScrollView>
        <View style={styles.dock}>
          {/* Kept out of the scrolling body, which a long pair can fill, so a failure is never hidden. */}
          {props.error && <InlineAlert tone='error' title={props.error} />}
          {props.notice && <InlineAlert tone='warning' title={props.notice} />}
          {!props.readOnly && <NumericKeypad onKeyPress={props.onKeyPress} keyHeight={height < COMPACT_HEIGHT ? COMPACT_KEY_HEIGHT : undefined} />}
        </View>
        {!props.readOnly && <SwapTokenSheet {...props.tokenSheet} />}
        {!props.readOnly && <SwapSettingsSheet {...props.settingsSheet} />}
      </Screen>
    </View>
  );
};
