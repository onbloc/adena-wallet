import React, { ReactElement, useRef, useState } from 'react';
import { Pressable, PressableStateCallbackType, ScrollView, StyleProp, TextInputInstance, useWindowDimensions, View, ViewStyle } from 'react-native';

import { LocalTokenIcon } from '../../../domain/token';
import { useThemeColors } from '../../../theme';
import { formatAddress } from '../../../utils/address';
import { Avatar, Button, Divider, Icon, Text } from '../../atoms';
import {
  AssetRow,
  BottomSheet,
  FeeSelectorProps,
  InlineAlert,
  KeypadKey,
  KeyValueRow,
  NumericKeypad,
  ReviewSheet,
  Screen,
  SearchField,
  SectionLabel,
  TextField,
  TokenImage,
  TopBar,
} from '../../molecules';
import { Trend } from '../../view-models';
import { useStyles } from './send-amount.styles';

// All labels are pre-formatted with their symbols (fees are always in the native token).
export interface TransferReview {
  amountLabel: string;
  // Bare number for the "You send" hero; falls back to `amountLabel`.
  amountValue?: string;
  amountFiatLabel?: string;
  recipientName?: string;
  recipientAddress: string;
  // Sending account's name.
  fromName?: string;
  networkName: string;
  memo?: string;
  totalLabel?: string;
  totalFiatLabel?: string;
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
  // Pre-formatted fiat estimate of the amount, e.g. "≈ $12.30".
  fiatLabel?: string;
  available?: string;
  recipientAddress: string;
  recipientLabel: string;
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

// Token pill at the right end of the amount row that opens the token picker.
const TokenSelector = ({ symbol, localIcon, imageUrl, onPress }: TokenSelectorProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const stylePressable = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.tokenSelector, pressed && styles.pressed];

  return (
    <Pressable accessibilityRole='button' accessibilityLabel={`Select token, ${symbol}`} onPress={onPress} style={stylePressable}>
      <TokenImage symbol={symbol} localIcon={localIcon} imageUrl={imageUrl} size={28} />
      <Text variant='row'>{symbol}</Text>
      <Icon name='chevronDown' size={20} color={colors.icon.primary} />
    </Pressable>
  );
};

interface RecipientHeaderProps {
  label: string;
  address: string;
  onPress?: () => void;
}

const RecipientHeader = ({ label, address, onPress }: RecipientHeaderProps): ReactElement => {
  const styles = useStyles();
  const content = (
    <>
      <Avatar name={label} size={28} />
      <View style={styles.recipientTexts}>
        <Text variant='row' numberOfLines={1}>{label}</Text>
        <Text variant='meta' color='secondary' tabular numberOfLines={1}>{formatAddress(address)}</Text>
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
    <BottomSheet visible={visible} title='Select a token' onClose={onClose}>
      <SearchField value={query} onChangeText={setQuery} placeholder='Search tokens' />
      <SectionLabel label='Your tokens' />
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

// Below this window height (iPhone SE and mini) the keypad rows shrink so the form and keypad fit.
const COMPACT_HEIGHT = 820;
const COMPACT_KEY_HEIGHT = 44;

export const SendAmountPage = (props: SendAmountPageProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const { height } = useWindowDimensions();
  const maxDisabled = props.available === undefined;
  const styleMemo = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.memoRow, pressed && styles.pressed];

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
        <RecipientHeader label={props.recipientLabel} address={props.recipientAddress} onPress={props.onChangeRecipient} />
        <Divider />
        <View style={styles.amountRow}>
          <Text variant='display' tabular numberOfLines={1} adjustsFontSizeToFit style={styles.amount}>
            {props.amount || '0'}
          </Text>
          <TokenSelector symbol={props.symbol} localIcon={props.tokenLocalIcon} imageUrl={props.tokenImageUrl} onPress={props.onOpenTokenPicker} />
        </View>
        <View style={styles.balanceRow}>
          <Text variant='meta' color='secondary' tabular numberOfLines={1} style={styles.fiat}>{props.fiatLabel ?? ''}</Text>
          <Text variant='meta' color='secondary' tabular numberOfLines={1} style={styles.available}>{`${props.available ?? '…'} ${props.symbol}`}</Text>
          <Pressable accessibilityRole='button' accessibilityLabel='Max' accessibilityState={{ disabled: maxDisabled }} disabled={maxDisabled} onPress={props.onMax} hitSlop={8}>
            <Text variant='meta' color={maxDisabled ? 'disabled' : 'primary'} style={styles.max}>Max</Text>
          </Pressable>
        </View>
        <Divider />
        <Pressable accessibilityRole='button' accessibilityLabel={`Memo, ${props.memo || 'Optional'}`} onPress={props.onOpenMemo} style={styleMemo}>
          <Text variant='meta' color='secondary'>Memo</Text>
          <Text variant='meta' color={props.memo ? 'primary' : 'secondary'} numberOfLines={1} style={styles.memoValue}>{props.memo || 'Optional'}</Text>
          <Icon name='chevronRight' size={16} color={colors.icon.secondary} />
        </Pressable>
        <NumericKeypad onKeyPress={props.onKeyPress} keyHeight={height < COMPACT_HEIGHT ? COMPACT_KEY_HEIGHT : undefined} />
        {/* Below the keypad so an alert appearing mid-entry never shifts the keys. */}
        {props.error && <InlineAlert tone='error' title={props.error} />}
        {!props.error && props.notice && <InlineAlert tone='warning' title={props.notice} />}
      </ScrollView>
      {props.review && (
        <ReviewSheet
          visible
          title='Review send'
          rows={[
            ...(props.review.fromName ? [{ label: 'From wallet', value: props.review.fromName, emphasis: true }] : []),
            { label: 'Network', value: props.review.networkName, emphasis: true },
            ...(props.review.memo ? [{ label: 'Memo', value: props.review.memo, multiline: true }] : []),
          ]}
          fee={props.review.fee}
          totals={props.review.totalLabel !== undefined && (
            <>
              <Divider />
              <KeyValueRow label='Total' value={props.review.totalLabel} emphasis />
              {props.review.totalFiatLabel && (
                <Text variant='meta' color='secondary' tabular align='right'>{`${props.review.totalFiatLabel} including network fee`}</Text>
              )}
            </>
          )}
          error={props.reviewError}
          confirmLabel={`Send ${props.review.amountLabel}`}
          confirming={props.confirming}
          onConfirm={props.onConfirm}
          onClose={props.onCloseReview}
        >
          <View style={styles.reviewAmount}>
            <Text variant='meta' color='secondary' style={styles.caps}>You send</Text>
            {props.review.amountValue
              ? (
                  <View style={styles.reviewAmountRow}>
                    <Text variant='display' tabular adjustsFontSizeToFit numberOfLines={1} style={styles.reviewAmountLabel}>{props.review.amountValue}</Text>
                    <Text variant='row'>{props.symbol}</Text>
                  </View>
                )
              : <Text variant='display' tabular adjustsFontSizeToFit numberOfLines={1}>{props.review.amountLabel}</Text>}
            {props.review.amountFiatLabel ? <Text variant='body' color='secondary' tabular>{props.review.amountFiatLabel}</Text> : null}
          </View>
          <View style={styles.reviewRecipient}>
            <Text variant='meta' style={[styles.caps, styles.inverseMuted]}>To</Text>
            {props.review.recipientName ? <Text variant='section' color='inverse'>{props.review.recipientName}</Text> : null}
            <Text variant='meta' color='inverse' tabular selectable style={styles.inverseMuted}>{props.review.recipientAddress}</Text>
          </View>
        </ReviewSheet>
      )}
      <MemoSheet visible={props.memoSheetVisible} memo={props.memo} onChangeMemo={props.onChangeMemo} onClose={props.onCloseMemo} />
      <TokenPickerSheet visible={props.tokenPickerVisible} options={props.tokenOptions} onSelect={props.onSelectToken} onClose={props.onCloseTokenPicker} />
    </Screen>
  );
};
