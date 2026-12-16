import React, { ReactElement, useEffect, useRef, useState } from 'react';
import { BackHandler, Pressable, PressableStateCallbackType, ScrollView, StyleProp, useWindowDimensions, View, ViewStyle } from 'react-native';

import { useScreenReaderEnabled } from '../../../hooks/use-screen-reader-enabled';
import { SwapAction, SwapActionState } from '../../../presenters/swap.presenter';
import { useThemeColors } from '../../../theme';
import { Button, Icon, IconButton, Spinner, Text } from '../../atoms';
import { BottomSheet, EmptyState, InlineAlert, KeypadKey, NumericKeypad, Screen, TopBar } from '../../molecules';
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

export interface SwapReviewRow {
  label: string;
  value: string;
  // Label above the value, as the rate is drawn.
  stacked?: boolean;
  // Also shown while the details are collapsed.
  pinned?: boolean;
}

export interface SwapReviewSide {
  // Read out with the amount only, e.g. "You receive (estimated)".
  caption: string;
  amountLabel: string;
  fiatLabel?: string;
}

export interface SwapReviewView {
  // "You’re swapping", or the wrap or unwrap naming itself.
  title: string;
  // Quote source under the title, e.g. "GnoSwap".
  providerLabel?: string;
  confirmLabel: string;
  // e.g. "Submitting swap…" while the transaction is sent.
  submittingLabel: string;
  pay: SwapReviewSide;
  receive: SwapReviewSide;
  // In display order; Show more reveals the rows that are not pinned.
  rows: SwapReviewRow[];
  warning?: string;
  // The selected fee can no longer pay for the transaction.
  feeTooLow?: boolean;
}

export interface SwapPageProps {
  // Chat proposals lock the pair and exact amount but still use the native review.
  readOnly?: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
  // Shown instead of the form on networks without GnoSwap.
  unavailable?: { title: string; description: string };
  // Network of the trade at the top right, e.g. "Gno.land".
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

// Android back steps out of the pending view instead of closing the modal.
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

// Share of the window the review body may take, so the buttons stay on screen with the details expanded.
const REVIEW_BODY_MAX_RATIO = 0.62;

const ReviewCard = ({ side, testID }: { side: SwapReviewSide; testID: string }): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.reviewCard} accessible accessibilityLabel={`${side.caption}, ${side.amountLabel}${side.fiatLabel ? `, ${side.fiatLabel}` : ''}`} testID={testID}>
      <Text variant='title' tabular selectable numberOfLines={1} adjustsFontSizeToFit style={styles.reviewAmount}>{side.amountLabel}</Text>
      {side.fiatLabel && <Text variant='body' color='secondary' tabular>{side.fiatLabel}</Text>}
    </View>
  );
};

const ReviewRow = ({ row }: { row: SwapReviewRow }): ReactElement => {
  const styles = useStyles();

  if (row.stacked) {
    return (
      <View style={styles.reviewRowStacked} accessible accessibilityLabel={`${row.label}, ${row.value}`}>
        <Text variant='meta' color='secondary'>{row.label}</Text>
        <Text variant='body' tabular selectable>{row.value}</Text>
      </View>
    );
  }

  return (
    <View style={styles.reviewRow} accessible accessibilityLabel={`${row.label}, ${row.value}`}>
      <Text variant='row' style={styles.reviewRowLabel}>{row.label}</Text>
      <Text variant='meta' color='secondary' tabular selectable align='right' style={styles.reviewRowValue}>{row.value}</Text>
    </View>
  );
};

interface SwapReviewSheetProps {
  review?: SwapReviewView;
  confirming: boolean;
  confirmDisabled?: boolean;
  error?: string;
  onConfirm: () => void;
  onBack: () => void;
}

// "You’re swapping" sheet over the form: both amounts, the network fee, and the rest under Show more.
const SwapReviewSheet = ({ review, confirming, confirmDisabled, error, onConfirm, onBack }: SwapReviewSheetProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const { height } = useWindowDimensions();
  const [expanded, setExpanded] = useState(false);
  // The last review stays drawn while the sheet slides away.
  const [shown, setShown] = useState(review);

  if (review && review !== shown) {
    setShown(review);
  }

  // Each review opens collapsed.
  const [wasOpen, setWasOpen] = useState(Boolean(review));

  if (Boolean(review) !== wasOpen) {
    setWasOpen(Boolean(review));

    if (review) {
      setExpanded(false);
    }
  }

  const current = review ?? shown;
  const rows = current ? (expanded ? current.rows : current.rows.filter(row => row.pinned)) : [];

  return (
    <BottomSheet
      visible={Boolean(review)}
      title={current?.title ?? ''}
      description={current?.providerLabel}
      hideClose
      dismissible={!confirming}
      onClose={onBack}
    >
      {current && (
        <>
          <ScrollView
            style={{ maxHeight: Math.round(height * REVIEW_BODY_MAX_RATIO) }}
            contentContainerStyle={styles.reviewBody}
            keyboardShouldPersistTaps='handled'
            nestedScrollEnabled
            testID='swap-review'
          >
            <ReviewCard side={current.pay} testID='swap-review-pay' />
            <Icon name='arrowDown' size={16} color={colors.icon.secondary} />
            <ReviewCard side={current.receive} testID='swap-review-receive' />
            <Pressable accessibilityRole='button' accessibilityState={{ expanded }} onPress={() => setExpanded(value => !value)} style={styles.showMore} testID='swap-review-more'>
              <Text variant='row'>{expanded ? 'Show less' : 'Show more'}</Text>
            </Pressable>
            <View testID='swap-review-details'>
              {rows.map(row => <ReviewRow key={row.label} row={row} />)}
            </View>
            {current.warning && <InlineAlert tone='warning' title={current.warning} />}
            {error && <InlineAlert tone='error' title='Transaction failed' description={error} />}
          </ScrollView>
          <View style={styles.reviewActions}>
            {confirming
              // Back is hidden while the transaction is sent; only the progress shows.
              ? <Button label={current.confirmLabel} tone='secondary' loading loadingLabel={current.submittingLabel} testID='review-confirm' />
              : (
                  <>
                    <Button label='Back' tone='secondary' fullWidth={false} onPress={onBack} testID='review-back' />
                    <Button label={current.confirmLabel} disabled={current.feeTooLow || confirmDisabled} onPress={onConfirm} style={styles.reviewConfirm} testID='review-confirm' />
                  </>
                )}
          </View>
        </>
      )}
    </BottomSheet>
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
        <SwapReviewSheet review={props.review} confirming={props.confirming} confirmDisabled={props.confirmDisabled} error={props.reviewError} onConfirm={props.onConfirm} onBack={props.onCloseReview} />
      </Screen>
    </View>
  );
};
