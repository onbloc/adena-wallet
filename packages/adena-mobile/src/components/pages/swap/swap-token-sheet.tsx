import React, { ReactElement, useRef } from 'react';
import { Pressable, PressableStateCallbackType, ScrollView, StyleProp, TextInputInstance, useWindowDimensions, View, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { LocalTokenIcon } from '../../../domain/token';
import { useKeyboardHeight } from '../../../hooks/use-keyboard-height';
import { Badge, Skeleton, Text } from '../../atoms';
import { BottomSheet, EmptyState, InlineAlert, SearchField, SectionLabel, TokenImage } from '../../molecules';
import { useStyles } from './swap.styles';

export interface SwapTokenView {
  id: string;
  symbol: string;
  name: string;
  localIcon?: LocalTokenIcon;
  imageUrl?: string;
  // Shortened package path; absent for the native coin. Shown for unverified tokens only.
  pathLabel?: string;
  balanceLabel?: string;
  fiatLabel?: string;
  verified: boolean;
}

export interface SwapTokenSheetProps {
  visible: boolean;
  title: string;
  query: string;
  onChangeQuery: (value: string) => void;
  // Network the list belongs to, beside the first section label, e.g. "Gno.land".
  networkLabel?: string;
  // Suggested chips above the list.
  quickTokens: SwapTokenView[];
  tokens: SwapTokenView[];
  loading: boolean;
  error?: string;
  onSelect: (tokenId: string) => void;
  onClose: () => void;
}

// Share of the window the list takes, and the room the sheet title and search field keep above it.
const LIST_HEIGHT_RATIO = 0.5;
const SHEET_CHROME_HEIGHT = 200;
const MIN_LIST_HEIGHT = 160;

// A fixed list height keeps the fit-to-contents sheet from resizing as results load or filter,
// and shrinks it while the keyboard is up so the title and search field stay on screen.
const useListHeight = (): number => {
  const { height } = useWindowDimensions();
  const { top } = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();
  const available = height - top - keyboardHeight - SHEET_CHROME_HEIGHT;

  return Math.max(MIN_LIST_HEIGHT, Math.round(Math.min(height * LIST_HEIGHT_RATIO, available)));
};

// Text-only chip.
const QuickToken = ({ token, onSelect }: { token: SwapTokenView; onSelect: (id: string) => void }): ReactElement => {
  const styles = useStyles();
  const stylePressable = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.quickToken, pressed && styles.quickTokenPressed];

  return (
    <Pressable accessibilityRole='button' accessibilityLabel={token.symbol} onPress={() => onSelect(token.id)} style={stylePressable} testID={`swap-quick-token-${token.id}`}>
      <Text variant='tab' numberOfLines={1} style={styles.quickTokenLabel}>{token.symbol}</Text>
    </Pressable>
  );
};

// "12.5 GNS" for a held token, the symbol alone otherwise; an unverified token also names its package.
export const tokenRowCaption = (token: SwapTokenView): string =>
  [token.balanceLabel ? `${token.balanceLabel} ${token.symbol}` : token.symbol, token.verified ? undefined : token.pathLabel].filter(Boolean).join(' · ');

const TokenRow = ({ token, onSelect }: { token: SwapTokenView; onSelect: (id: string) => void }): ReactElement => {
  const styles = useStyles();
  const stylePressable = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.tokenRow, pressed && styles.tokenRowPressed];

  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={`${token.name}, ${token.symbol}`}
      onPress={() => onSelect(token.id)}
      style={stylePressable}
      testID={`swap-token-${token.id}`}
    >
      <TokenImage symbol={token.symbol} localIcon={token.localIcon} imageUrl={token.imageUrl} size={32} />
      <View style={styles.tokenRowText}>
        <View style={styles.tokenRowTitle}>
          <Text variant='row' numberOfLines={1} style={styles.tokenRowName}>{token.name}</Text>
          {!token.verified && <Badge label='Unverified' tone='warning' />}
        </View>
        <Text variant='meta' color='secondary' tabular numberOfLines={1}>{tokenRowCaption(token)}</Text>
      </View>
      {token.fiatLabel && (
        <View style={styles.tokenRowBalance}>
          <Text variant='meta' color='secondary' tabular numberOfLines={1}>{token.fiatLabel}</Text>
        </View>
      )}
    </Pressable>
  );
};

// Section label with the network on the right of the first one.
const SectionHeader = ({ label, trailing, strong }: { label: string; trailing?: string; strong?: boolean }): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.sectionHeader}>
      {strong ? <Text variant='row' accessibilityRole='header'>{label}</Text> : <SectionLabel label={label} />}
      {trailing && <Text variant='meta' color='secondary' numberOfLines={1} style={styles.sectionHeaderTrailing}>{trailing}</Text>}
    </View>
  );
};

// Search by name, symbol or path; suggested chips, then held tokens, then every other token by 24h volume.
export const SwapTokenSheet = (props: SwapTokenSheetProps): ReactElement => {
  const styles = useStyles();
  const inputRef = useRef<TextInputInstance>(null);
  const listHeight = useListHeight();
  const searching = props.query.length > 0;
  const held = searching ? [] : props.tokens.filter(token => token.balanceLabel !== undefined);
  const others = searching ? props.tokens : props.tokens.filter(token => token.balanceLabel === undefined);
  const suggested = searching ? [] : props.quickTokens;

  return (
    <BottomSheet visible={props.visible} title={props.title} hideClose onClose={props.onClose}>
      <SearchField
        ref={inputRef}
        value={props.query}
        onChangeText={props.onChangeQuery}
        placeholder='Search tokens'
        returnKeyType='search'
      />
      <ScrollView
        style={{ height: listHeight }}
        contentContainerStyle={styles.sheetListContent}
        keyboardShouldPersistTaps='handled'
        keyboardDismissMode='on-drag'
        nestedScrollEnabled
      >
        {suggested.length > 0 && (
          <>
            <SectionHeader label='Suggested' trailing={props.networkLabel} strong />
            <View style={styles.quickTokens}>
              {suggested.map(token => <QuickToken key={token.id} token={token} onSelect={props.onSelect} />)}
            </View>
          </>
        )}
        {props.error && <InlineAlert tone='error' title={props.error} />}
        {held.length > 0 && (
          <View>
            <SectionHeader label='Your tokens' trailing={suggested.length > 0 ? undefined : props.networkLabel} />
            {held.map(token => <TokenRow key={token.id} token={token} onSelect={props.onSelect} />)}
          </View>
        )}
        <View>
          {(others.length > 0 || props.loading || held.length === 0) && (
            <SectionHeader
              label={searching ? 'Results' : 'Popular tokens'}
              trailing={suggested.length > 0 || held.length > 0 ? undefined : props.networkLabel}
            />
          )}
          {props.loading && (
            <View style={styles.skeletons}>
              {[0, 1, 2].map(index => <Skeleton key={index} height={52} rounded />)}
            </View>
          )}
          {!props.loading && props.tokens.length === 0 && !props.error && (
            <EmptyState title='No tokens found' description='Try another name, symbol or package path.' />
          )}
          {others.map(token => <TokenRow key={token.id} token={token} onSelect={props.onSelect} />)}
        </View>
      </ScrollView>
    </BottomSheet>
  );
};
