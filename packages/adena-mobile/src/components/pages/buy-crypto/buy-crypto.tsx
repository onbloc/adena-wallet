import React, { ReactElement } from 'react';
import { Pressable, PressableStateCallbackType, ScrollView, StyleProp, useWindowDimensions, View, ViewStyle } from 'react-native';

import { LocalTokenIcon } from '../../../domain/token';
import { useThemeColors } from '../../../theme';
import { Button, Divider, Icon, Text } from '../../atoms';
import { BottomSheet, InlineAlert, KeypadKey, NumericKeypad, Screen, TokenImage, TopBar } from '../../molecules';
import { useStyles } from './buy-crypto.styles';

export interface BuyTokenView {
  key: string;
  symbol: string;
  name: string;
  localIcon?: LocalTokenIcon;
  imageUrl?: string;
  // Held amount without the symbol, e.g. "12.5"; omitted while unknown.
  quantity?: string;
  // USD value of the holding, e.g. "$22.29".
  valueLabel?: string;
}

export interface BuyCryptoPageProps {
  // Grouped fiat amount as typed, e.g. "1,250.5".
  amountLabel: string;
  currency: string;
  // Token equivalent of the amount, e.g. "~120.5 GNOT".
  estimateLabel?: string;
  token?: BuyTokenView;
  tokenOptions: BuyTokenView[];
  tokenPickerVisible: boolean;
  onOpenTokenPicker: () => void;
  onCloseTokenPicker: () => void;
  onSelectToken: (key: string) => void;
  // Quick fiat amounts as plain decimals, e.g. ["100", "300", "1000"].
  presets?: string[];
  onPreset?: (amount: string) => void;
  // Set when no provider supports the selected token.
  unavailable?: { title: string; description: string };
  canContinue: boolean;
  onKeyPress: (key: KeypadKey) => void;
  onContinue: () => void;
  onBack: () => void;
}

// Below this window height (iPhone SE and mini) the keypad rows shrink so the amount, chips and keypad fit.
const COMPACT_HEIGHT = 820;
const COMPACT_KEY_HEIGHT = 44;

const currencySymbol = (currency: string): string => (currency === 'USD' ? '$' : '');

const PresetChip = ({ label, onPress }: { label: string; onPress: () => void }): ReactElement => {
  const styles = useStyles();
  const stylePressable = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.preset, pressed && styles.presetPressed];

  return (
    <Pressable accessibilityRole='button' accessibilityLabel={label} onPress={onPress} style={stylePressable}>
      <Text variant='row' tabular>{label}</Text>
    </Pressable>
  );
};

interface TokenChoiceProps {
  option: BuyTokenView;
  selected: boolean;
  onSelect: (key: string) => void;
}

// Name over "SYMBOL · balance", with the holding's value or the selection on the right.
const TokenChoice = ({ option, selected, onSelect }: TokenChoiceProps): ReactElement => {
  const styles = useStyles();
  const detail = option.quantity ? `${option.symbol} · ${option.quantity}` : option.symbol;
  const trailing = selected ? 'Selected' : option.valueLabel;
  const handlePress = (): void => onSelect(option.key);
  const stylePressable = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.choice, pressed && styles.tokenRowPressed];

  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={[option.name, detail, trailing].filter(Boolean).join(', ')}
      accessibilityState={{ selected }}
      onPress={handlePress}
      style={stylePressable}
    >
      <View style={styles.choiceTexts}>
        <Text variant='row' numberOfLines={1}>{option.name}</Text>
        <Text variant='meta' color='secondary' tabular numberOfLines={1}>{detail}</Text>
      </View>
      {trailing && <Text variant='meta' color='secondary' tabular numberOfLines={1}>{trailing}</Text>}
    </Pressable>
  );
};

export const BuyCryptoPage = (props: BuyCryptoPageProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const { height } = useWindowDimensions();
  const symbol = currencySymbol(props.currency);
  const canPick = props.tokenOptions.length > 1;
  const tokenRowStyle = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.tokenRow, pressed && canPick && styles.tokenRowPressed];

  return (
    <Screen
      scrollable={false}
      header={<TopBar title='Buy' onBack={props.onBack} />}
      footer={<Button label='Continue' disabled={!props.canContinue} onPress={props.onContinue} testID='buy-continue' />}
    >
      <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent} keyboardShouldPersistTaps='handled'>
        <Text
          variant='display'
          tabular
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[styles.amount, !props.amountLabel && styles.amountPlaceholder]}
          accessibilityLabel={`Amount, ${props.amountLabel || '0'} ${props.currency}`}
          testID='buy-amount'
        >
          {props.amountLabel ? `${symbol}${props.amountLabel}` : `${symbol}0.00`}
        </Text>
        {props.token && (
          <Pressable
            accessibilityRole='button'
            accessibilityLabel={`${props.token.name}, ${props.estimateLabel ?? props.token.symbol}`}
            disabled={!canPick}
            onPress={props.onOpenTokenPicker}
            style={tokenRowStyle}
            testID='buy-token'
          >
            <TokenImage symbol={props.token.symbol} localIcon={props.token.localIcon} imageUrl={props.token.imageUrl} size={24} />
            <Text variant='body' color='secondary' tabular numberOfLines={1} style={styles.estimate}>{props.estimateLabel ?? props.token.symbol}</Text>
            {canPick && <Icon name='chevronRight' size={18} color={colors.icon.primary} />}
          </Pressable>
        )}
        {props.presets && props.presets.length > 0 && (
          <View style={styles.presets}>
            {props.presets.map(preset => <PresetChip key={preset} label={`${symbol}${preset}`} onPress={() => props.onPreset?.(preset)} />)}
          </View>
        )}
        {props.unavailable && <InlineAlert tone='neutral' title={props.unavailable.title} description={props.unavailable.description} />}
        <NumericKeypad onKeyPress={props.onKeyPress} keyHeight={height < COMPACT_HEIGHT ? COMPACT_KEY_HEIGHT : undefined} />
      </ScrollView>
      <BottomSheet visible={props.tokenPickerVisible} title='Choose token' hideClose onClose={props.onCloseTokenPicker}>
        <View>
          {props.tokenOptions.map((option, index) => (
            <View key={option.key}>
              {index > 0 && <Divider />}
              <TokenChoice option={option} selected={option.key === props.token?.key} onSelect={props.onSelectToken} />
            </View>
          ))}
        </View>
      </BottomSheet>
    </Screen>
  );
};
