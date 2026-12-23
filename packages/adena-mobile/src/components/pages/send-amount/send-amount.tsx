import React, { ReactElement, useRef, useState } from 'react';
import { Pressable, PressableStateCallbackType, ScrollView, StyleProp, TextInputInstance, useWindowDimensions, View, ViewStyle } from 'react-native';

import { LocalTokenIcon } from '../../../domain/token';
import { useThemeColors } from '../../../theme';
import { formatAddress } from '../../../utils/address';
import { Avatar, Badge, Button, Divider, Icon, Text } from '../../atoms';
import {
  AssetRow,
  BottomSheet,
  FeeSelectorProps,
  InlineAlert,
  KeypadKey,
  KeyValueRow,
  NumericKeypad,
  Screen,
  SearchField,
  TextField,
  TokenImage,
  TopBar,
} from '../../molecules';
import { Trend } from '../../view-models';
import { useStyles } from './send-amount.styles';

// All labels are pre-formatted with their symbols.
export interface TransferReview {
  amountLabel: string;
  // Number and symbol of the "You send" hero, from the reviewed token; falls back to `amountLabel`.
  amountParts?: { value: string; symbol: string };
  amountFiatLabel?: string;
  // Network the transfer is broadcast on.
  networkLabel: string;
  // Set for a user-added network, whose name may copy a built-in one.
  customChainId?: string;
  // Full key of a token outside the curated list; absent for curated tokens and the native coin.
  tokenPath?: string;
  recipientName?: string;
  recipientAddress: string;
  // Sending account's name.
  fromName?: string;
  memo?: string;
  // Selected tier's fee (plus any storage deposit): USD when priced, otherwise in the fee token.
  feeLabel: string;
  // The storage deposit could not be measured, so `feeLabel` may not cover everything the tx locks.
  storageDepositUnknown?: boolean;
  fee: FeeSelectorProps;
}

export interface TokenOptionView {
  key: string;
  symbol: string;
  name: string;
  balanceLabel?: string;
  localIcon?: LocalTokenIcon;
  imageUrl?: string;
  valueLabel?: string;
  changeLabel?: string;
  trend?: Trend;
}

export interface SendAmountPageProps {
  amount: string;
  symbol: string;
  tokenLocalIcon?: LocalTokenIcon;
  tokenImageUrl?: string;
  // Pre-formatted fiat value of the amount, e.g. "$12.30".
  fiatLabel?: string;
  available?: string;
  recipientAddress: string;
  recipientLabel: string;
  // e.g. "2 previous transfers"; the short address is shown without one.
  recipientCaption?: string;
  // Estimated network fee above the keypad, e.g. "<$0.01" or "0.0001 GNOT".
  feeLabel?: string;
  onChangeRecipient?: () => void;
  error?: string;
  // Non-error status, e.g. a previous transfer still awaiting confirmation.
  notice?: string;
  canReview: boolean;
  preparing: boolean;
  onKeyPress: (key: KeypadKey) => void;
  onMax: () => void;
  onReview: () => void;
  onBack: () => void;
  review?: TransferReview;
  confirming: boolean;
  reviewError?: string;
  onConfirm: () => void;
  onCloseReview: () => void;
  memo: string;
  onChangeMemo: (value: string) => void;
  memoSheetVisible: boolean;
  onOpenMemo: () => void;
  onCloseMemo: () => void;
  tokenOptions: TokenOptionView[];
  tokenPickerVisible: boolean;
  onOpenTokenPicker: () => void;
  onCloseTokenPicker: () => void;
  onSelectToken: (tokenId: string) => void;
}

interface TokenSelectorProps {
  symbol: string;
  localIcon?: LocalTokenIcon;
  imageUrl?: string;
  onPress: () => void;
}

// Token selector at the right end of the amount row that opens the token picker.
const TokenSelector = ({ symbol, localIcon, imageUrl, onPress }: TokenSelectorProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const stylePressable = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.tokenSelector, pressed && styles.dimmed];

  return (
    <Pressable accessibilityRole='button' accessibilityLabel={`Select token, ${symbol}`} onPress={onPress} hitSlop={8} style={stylePressable}>
      <TokenImage symbol={symbol} localIcon={localIcon} imageUrl={imageUrl} size={24} />
      <Text variant='row'>{symbol}</Text>
      <Icon name='chevronDown' size={16} color={colors.icon.primary} />
    </Pressable>
  );
};

interface RecipientHeaderProps {
  label: string;
  address: string;
  caption?: string;
  onPress?: () => void;
}

const RecipientHeader = ({ label, address, caption, onPress }: RecipientHeaderProps): ReactElement => {
  const styles = useStyles();
  const content = (
    <>
      <Avatar name={label} size={24} />
      <View style={styles.recipientTexts}>
        <Text variant='row' numberOfLines={1}>{label}</Text>
        <Text variant='meta' color='secondary' tabular numberOfLines={1}>{caption ?? formatAddress(address)}</Text>
      </View>
    </>
  );

  if (!onPress) {
    return <View style={styles.recipient}>{content}</View>;
  }

  const stylePressable = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.recipient, pressed && styles.pressed];

  return (
    <Pressable accessibilityRole='button' accessibilityLabel={`${label}, ${formatAddress(address)}`} onPress={onPress} style={stylePressable}>
      {content}
    </Pressable>
  );
};

interface MemoSheetProps {
  visible: boolean;
  memo: string;
  onChangeMemo: (value: string) => void;
  onClose: () => void;
}

// Focuses as the sheet presents so the keyboard rises with it; retried once it settles.
const MemoSheet = ({ visible, memo, onChangeMemo, onClose }: MemoSheetProps): ReactElement => {
  const inputRef = useRef<TextInputInstance>(null);

  const focus = (): void => {
    if (!inputRef.current?.isFocused()) {
      inputRef.current?.focus();
    }
  };

  return (
    <BottomSheet visible={visible} title='Memo' onClose={onClose} onWillOpen={focus} onOpened={focus}>
      <TextField
        ref={inputRef}
        label='Memo (optional)'
        value={memo}
        onChangeText={onChangeMemo}
        placeholder='Add a note'
        maxLength={256}
        returnKeyType='done'
        submitBehavior='blurAndSubmit'
        onSubmitEditing={onClose}
      />
      <Button label='Done' onPress={onClose} />
    </BottomSheet>
  );
};

interface TokenPickerSheetProps {
  visible: boolean;
  options: TokenOptionView[];
  onSelect: (tokenId: string) => void;
  onClose: () => void;
}

// Share of the window the token list may take before it scrolls.
const TOKEN_LIST_MAX_HEIGHT_RATIO = 0.6;

const TokenPickerSheet = ({ visible, options, onSelect, onClose }: TokenPickerSheetProps): ReactElement => {
  const styles = useStyles();
  const { height } = useWindowDimensions();
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const filtered = needle ? options.filter(option => option.name.toLowerCase().includes(needle) || option.symbol.toLowerCase().includes(needle)) : options;

  return (
    <BottomSheet visible={visible} title='Select a token' hideClose onClose={onClose}>
      <SearchField value={query} onChangeText={setQuery} placeholder='Search tokens' />
      <Text variant='body' color='secondary' accessibilityRole='header'>Your tokens</Text>
      <ScrollView
        style={[styles.tokenList, { maxHeight: Math.round(height * TOKEN_LIST_MAX_HEIGHT_RATIO) }]}
        contentContainerStyle={styles.tokenListContent}
        keyboardShouldPersistTaps='handled'
        nestedScrollEnabled
      >
        {filtered.map((option) => {
          const handlePress = (): void => onSelect(option.key);

          return (
            <AssetRow
              key={option.key}
              name={option.name}
              quantity={option.balanceLabel ?? option.symbol}
              value={option.valueLabel}
              change={option.changeLabel ? { label: option.changeLabel, trend: option.trend ?? Trend.NEUTRAL } : undefined}
              icon={<TokenImage symbol={option.symbol} localIcon={option.localIcon} imageUrl={option.imageUrl} size={32} />}
              onPress={handlePress}
            />
          );
        })}
      </ScrollView>
    </BottomSheet>
  );
};

interface SendReviewProps {
  review: TransferReview;
  confirming: boolean;
  error?: string;
  onConfirm: () => void;
  onBack: () => void;
}

const STORAGE_DEPOSIT_UNKNOWN_DESCRIPTION = 'It could not be measured before approval, so the transaction may lock more than the fee shown.';

// Full-page review; the network fee is the default tier's, shown as a static row.
const SendReview = ({ review, confirming, error, onConfirm, onBack }: SendReviewProps): ReactElement => {
  const styles = useStyles();
  // The card shows a shortened address; a tap reveals the full one to verify before sending.
  const [fullAddressShown, setFullAddressShown] = useState(false);
  const shortAddress = formatAddress(review.recipientAddress);
  const shownAddress = fullAddressShown ? review.recipientAddress : shortAddress;

  // Leaving mid-broadcast would let the same draft be confirmed again.
  const handleBack = (): void => {
    if (!confirming) {
      onBack();
    }
  };

  const toggleFullAddress = (): void => setFullAddressShown(shown => !shown);

  return (
    <Screen
      testID='send-review-page'
      header={<TopBar title='Review send' onBack={handleBack} />}
      footer={(
        <Button
          label={`Send ${review.amountLabel}`}
          loadingLabel='Broadcasting…'
          loading={confirming}
          disabled={review.fee.tooLow}
          onPress={onConfirm}
          testID='review-confirm'
        />
      )}
    >
      <View style={styles.reviewAmount}>
        <Text variant='tab' color='secondary' style={styles.caps}>You send</Text>
        {review.amountParts
          ? (
              <View style={styles.reviewAmountRow}>
                <Text variant='display' tabular adjustsFontSizeToFit numberOfLines={1} style={styles.heroAmount}>{review.amountParts.value}</Text>
                <Text variant='section'>{review.amountParts.symbol}</Text>
              </View>
            )
          : <Text variant='display' tabular adjustsFontSizeToFit numberOfLines={1} style={styles.heroAmount}>{review.amountLabel}</Text>}
        {review.amountFiatLabel ? <Text variant='body' color='secondary' tabular>{review.amountFiatLabel}</Text> : null}
      </View>
      <Pressable
        accessibilityRole='button'
        accessibilityLabel={['To', review.recipientName, review.recipientAddress].filter(Boolean).join(', ')}
        accessibilityHint={fullAddressShown ? 'Shortens the address' : 'Shows the full address'}
        accessibilityState={{ expanded: fullAddressShown }}
        onPress={toggleFullAddress}
        style={styles.reviewRecipient}
        testID='review-recipient'
      >
        <Text variant='tab' color='inverse' style={[styles.caps, styles.toLabel]}>To</Text>
        <Text
          variant='section'
          color='inverse'
          tabular={!review.recipientName}
          numberOfLines={fullAddressShown && !review.recipientName ? undefined : 1}
          style={!review.recipientName && styles.toAddress}
        >
          {review.recipientName ?? shownAddress}
        </Text>
        {review.recipientName ? <Text variant='meta' color='inverse' tabular style={styles.toAddress}>{shownAddress}</Text> : null}
      </Pressable>
      <View>
        {review.fromName && (
          <View style={styles.reviewRow}>
            <Text variant='meta' color='secondary'>From wallet</Text>
            <Text variant='row' numberOfLines={1} style={styles.reviewRowText}>{review.fromName}</Text>
          </View>
        )}
        <View
          accessible
          accessibilityLabel={['Network', review.networkLabel, ...(review.customChainId ? ['Custom', `chain ID ${review.customChainId}`] : [])].join(', ')}
          style={[styles.reviewRow, styles.reviewRowBreakable]}
        >
          <Text variant='meta' color='secondary'>Network</Text>
          <View style={styles.reviewRowNetwork}>
            <Text variant='row' align='right'>{review.networkLabel}</Text>
            {review.customChainId && <Text variant='meta' color='secondary' align='right'>{`Custom · ${review.customChainId}`}</Text>}
          </View>
        </View>
        {review.tokenPath && (
          <View accessible accessibilityLabel={`Token path, ${review.tokenPath}, Unverified`} style={[styles.reviewRow, styles.reviewRowBreakable]}>
            <Text variant='meta' color='secondary'>Token path</Text>
            <View style={styles.reviewRowValue}>
              {/* Never shortened: look-alike realms differ anywhere in the path. */}
              <Text variant='row' align='right'>{review.tokenPath}</Text>
              {/* The badge aligns itself to the start; the wrapper keeps it at the right edge. */}
              <View><Badge label='Unverified' tone='warning' /></View>
            </View>
          </View>
        )}
        <View accessible accessibilityLabel={`Network fee, ${review.feeLabel}`} style={styles.reviewRow} testID='review-fee'>
          <Text variant='meta' color='secondary'>Network fee</Text>
          <Text variant='row' tabular numberOfLines={1} style={styles.reviewRowText}>{review.feeLabel}</Text>
        </View>
        {review.memo
          ? (
              <>
                <View style={styles.reviewRowWrap}><KeyValueRow label='Memo' value={review.memo} emphasis multiline /></View>
                <Divider />
              </>
            )
          : null}
      </View>
      {review.fee.tooLow && <InlineAlert tone='error' title='Network fee too low' />}
      {review.storageDepositUnknown && <InlineAlert tone='warning' title='Storage deposit not estimated' description={STORAGE_DEPOSIT_UNKNOWN_DESCRIPTION} />}
      {error && <InlineAlert tone='error' title='Transaction failed' description={error} />}
    </Screen>
  );
};

// Below this window height (iPhone SE and mini) the keypad rows shrink so the form and keypad fit.
const COMPACT_HEIGHT = 820;
const COMPACT_KEY_HEIGHT = 44;

export const SendAmountPage = (props: SendAmountPageProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const { height } = useWindowDimensions();
  const maxDisabled = props.available === undefined;
  const styleMemo = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.memoRow, pressed && styles.pressed];

  if (props.review) {
    return (
      <SendReview
        review={props.review}
        confirming={props.confirming}
        error={props.reviewError}
        onConfirm={props.onConfirm}
        onBack={props.onCloseReview}
      />
    );
  }

  return (
    <Screen
      scrollable={false}
      header={<TopBar title='Send' onBack={props.onBack} />}
      footer={(
        <Button
          label='Review transfer'
          loadingLabel='Estimating fee…'
          disabled={!props.canReview}
          loading={props.preparing}
          onPress={props.onReview}
          testID='send-review'
        />
      )}
    >
      <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent} keyboardShouldPersistTaps='handled'>
        <RecipientHeader label={props.recipientLabel} address={props.recipientAddress} caption={props.recipientCaption} onPress={props.onChangeRecipient} />
        <Divider />
        <View style={styles.amountRow}>
          <Text variant='display' tabular numberOfLines={1} adjustsFontSizeToFit style={styles.heroAmount}>
            {props.amount || '0'}
          </Text>
          <TokenSelector symbol={props.symbol} localIcon={props.tokenLocalIcon} imageUrl={props.tokenImageUrl} onPress={props.onOpenTokenPicker} />
        </View>
        <View style={styles.balanceRow}>
          <Text variant='meta' color='secondary' tabular numberOfLines={1} style={styles.fiat}>{props.fiatLabel ?? ''}</Text>
          <Text variant='meta' color='secondary' tabular numberOfLines={1} style={styles.available}>{`${props.available ?? '…'} ${props.symbol}`}</Text>
          <Pressable accessibilityRole='button' accessibilityLabel='Max' accessibilityState={{ disabled: maxDisabled }} disabled={maxDisabled} onPress={props.onMax} hitSlop={8}>
            <Text variant='meta' color={maxDisabled ? 'disabled' : 'primary'}>Max</Text>
          </Pressable>
        </View>
        <Divider />
        {/* Memos stay reachable: exchanges need them to credit deposits. */}
        <Pressable accessibilityRole='button' accessibilityLabel={`Memo, ${props.memo || 'Optional'}`} onPress={props.onOpenMemo} style={styleMemo}>
          <Text variant='meta' color='secondary'>Memo</Text>
          <Text variant='meta' color={props.memo ? 'primary' : 'secondary'} numberOfLines={1} style={styles.memoValue}>{props.memo || 'Optional'}</Text>
          <Icon name='chevronRight' size={16} color={colors.icon.secondary} />
        </Pressable>
        {/* Keeps its height while the estimate loads so the keypad does not jump. */}
        <View style={styles.feeLine} testID='send-fee-estimate'>
          {props.feeLabel && (
            <>
              <Text variant='meta' color='secondary'>Network fee</Text>
              <Text variant='meta' color='secondary' tabular>{props.feeLabel}</Text>
            </>
          )}
        </View>
        <NumericKeypad onKeyPress={props.onKeyPress} keyHeight={height < COMPACT_HEIGHT ? COMPACT_KEY_HEIGHT : undefined} />
        {/* Below the keypad so an alert appearing mid-entry never shifts the keys. */}
        {props.error && <InlineAlert tone='error' title={props.error} />}
        {!props.error && props.notice && <InlineAlert tone='warning' title={props.notice} />}
      </ScrollView>
      <MemoSheet visible={props.memoSheetVisible} memo={props.memo} onChangeMemo={props.onChangeMemo} onClose={props.onCloseMemo} />
      <TokenPickerSheet visible={props.tokenPickerVisible} options={props.tokenOptions} onSelect={props.onSelectToken} onClose={props.onCloseTokenPicker} />
    </Screen>
  );
};
