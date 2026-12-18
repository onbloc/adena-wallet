import React, { ReactElement, ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { LocalTokenIcon } from '../../../domain/token';
import { formatAddress } from '../../../utils/address';
import { Avatar, Button, IconButton, Text } from '../../atoms';
import { AssetRow, AssetRowSkeleton, EmptyState, InlineAlert, ListRow, NftImage, Screen, SearchField, SectionLabel, TokenImage } from '../../molecules';
import { Trend } from '../../view-models';
import { styles, useStyles } from './search.styles';

export interface SearchTokenView {
  key: string;
  name: string;
  symbol: string;
  localIcon?: LocalTokenIcon;
  imageUrl?: string;
  // e.g. "GNOT" or "GNS · gno.land/r/gnoswap/gns".
  caption: string;
  // Trailing figure, e.g. "3d ago" or "119 transfers".
  value?: string;
}

export interface SearchWalletView {
  key: string;
  address: string;
  // e.g. "Your account · Main" or "Contact · Alice".
  caption: string;
  // A gno.land username the query resolved to; the row then leads with the name.
  username?: string;
}

export interface SearchCollectionView {
  key: string;
  name: string;
  imageUri?: string | null;
  imageLoading: boolean;
  // Curated collection logo, used when there is no item image.
  logoUrl?: string;
  value?: string;
}

// A row of the network's most traded tokens, shown before a query.
export interface TopTokenRowView {
  key: string;
  name: string;
  symbol: string;
  localIcon?: LocalTokenIcon;
  imageUrl?: string;
  // e.g. "$1.02B Vol"; the symbol when the volume is unknown.
  caption: string;
  price?: string;
  change?: string;
  trend: Trend;
}

// A starred token: symbol, price and 24h change.
export interface FavoriteTokenView {
  key: string;
  symbol: string;
  price?: string;
  change?: string;
  trend: Trend;
}

export interface TopTokensView {
  // False when the network has no DEX data to rank tokens by.
  supported: boolean;
  items: TopTokenRowView[];
  loading: boolean;
  error?: string;
}

export interface SearchPageProps {
  query: string;
  onChangeQuery: (value: string) => void;
  // False while the input is empty, so the page shows the top tokens instead of results.
  searching: boolean;
  // A username lookup is still pending, so "No results" waits for it.
  resolving?: boolean;
  // The remote token search failed, so the results may be incomplete.
  remoteFailed?: boolean;
  onRetryRemote?: () => void;
  tokens: SearchTokenView[];
  wallets: SearchWalletView[];
  collections: SearchCollectionView[];
  topTokens: TopTokensView;
  // Shown above the top tokens while the query is empty.
  favoriteTokens: FavoriteTokenView[];
  onOpenFavoriteToken: (key: string) => void;
  onOpenToken: (key: string) => void;
  onOpenWallet: (key: string) => void;
  onOpenCollection: (key: string) => void;
  onOpenTopToken: (key: string) => void;
  // Closes the page; the field's close button does this while the query is empty.
  onBack: () => void;
}

const ACCOUNT_AVATAR_LABEL = 'Acc';
const SKELETON_ROWS = 3;

const Section = ({ title, trailing, flat = false, children }: { title: string; trailing?: string; flat?: boolean; children: ReactNode }): ReactElement => (
  <View style={flat ? styles.flatSection : styles.section}>
    <View style={styles.sectionHeader}>
      <SectionLabel label={title} />
      {trailing && <Text variant='meta'>{trailing}</Text>}
    </View>
    {children}
  </View>
);

interface ResultRowProps {
  leading: ReactNode;
  label: string;
  description?: string;
  value?: string;
  onPress: () => void;
}

// Flat result row: no fill, a hairline under it.
const ResultRow = ({ leading, label, description, value, onPress }: ResultRowProps): ReactElement => {
  const rowStyles = useStyles();

  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={[label, description, value].filter(Boolean).join(', ')}
      onPress={onPress}
      style={({ pressed }) => [rowStyles.resultRow, pressed && rowStyles.pressed]}
    >
      {leading}
      <View style={rowStyles.resultTexts}>
        <Text variant='row' numberOfLines={1}>{label}</Text>
        {description && <Text variant='meta' color='secondary' numberOfLines={1}>{description}</Text>}
      </View>
      {value !== undefined && <Text variant='meta' color='secondary' numberOfLines={1}>{value}</Text>}
    </Pressable>
  );
};

const TokenRow = ({ token, onOpen }: { token: SearchTokenView; onOpen: (key: string) => void }): ReactElement => {
  const handlePress = (): void => onOpen(token.key);

  return (
    <ResultRow
      leading={<TokenImage symbol={token.symbol} localIcon={token.localIcon} imageUrl={token.imageUrl} />}
      label={token.name}
      description={token.caption}
      value={token.value}
      onPress={handlePress}
    />
  );
};

const CollectionRow = ({ collection, onOpen }: { collection: SearchCollectionView; onOpen: (key: string) => void }): ReactElement => {
  const handlePress = (): void => onOpen(collection.key);

  return (
    <ResultRow
      leading={collection.imageUri || collection.imageLoading
        ? <View style={styles.collectionThumbnail}><NftImage uri={collection.imageUri} loading={collection.imageLoading} /></View>
        : collection.logoUrl
          ? <TokenImage symbol={collection.name} imageUrl={collection.logoUrl} />
          : <Avatar name={collection.name} />}
      label={collection.name}
      value={collection.value}
      onPress={handlePress}
    />
  );
};

const CHANGE_COLORS = { [Trend.POSITIVE]: 'success', [Trend.NEGATIVE]: 'error', [Trend.NEUTRAL]: 'secondary' } as const;

const FavoriteTokens = ({ tokens, onOpen }: { tokens: FavoriteTokenView[]; onOpen: (key: string) => void }): ReactElement | null => {
  const cardStyles = useStyles();

  if (tokens.length === 0) {
    return null;
  }

  return (
    <Section title='Favorite tokens'>
      <ScrollView horizontal keyboardShouldPersistTaps='handled' showsHorizontalScrollIndicator={false} contentContainerStyle={cardStyles.favoriteCards} testID='search-favorite-tokens'>
        {tokens.map(token => (
          <Pressable
            key={token.key}
            accessibilityRole='button'
            accessibilityLabel={[token.symbol, token.price, token.change].filter(Boolean).join(', ')}
            onPress={() => onOpen(token.key)}
            style={({ pressed }) => [cardStyles.favoriteCard, pressed && cardStyles.pressed]}
          >
            <Text variant='row' numberOfLines={1}>{token.symbol}</Text>
            <Text variant='title' tabular numberOfLines={1} adjustsFontSizeToFit>{token.price ?? '–'}</Text>
            {token.change && <Text variant='meta' color={CHANGE_COLORS[token.trend]} tabular>{token.change}</Text>}
          </Pressable>
        ))}
      </ScrollView>
    </Section>
  );
};

const TopTokens = ({ topTokens, onOpen }: { topTokens: TopTokensView; onOpen: (key: string) => void }): ReactElement => {
  if (!topTokens.supported) {
    return <EmptyState title='Search tokens and wallets' description='Find tokens and NFT collections by name or symbol, or look up any wallet by its address.' />;
  }

  return (
    <Section title='Top tokens' trailing='Volume'>
      {topTokens.loading
        ? (
            <View accessibilityLabel='Loading top tokens' accessibilityState={{ busy: true }} style={styles.section}>
              {Array.from({ length: SKELETON_ROWS }, (_, index) => <AssetRowSkeleton key={index} />)}
            </View>
          )
        : topTokens.error
          ? <InlineAlert tone='error' title='Unable to load top tokens' description={topTokens.error} />
          : topTokens.items.length === 0
            ? <Text variant='meta' color='secondary'>No token trading data yet</Text>
            : topTokens.items.map(token => (
                <AssetRow
                  key={token.key}
                  name={token.name}
                  quantity={token.caption}
                  value={token.price}
                  change={token.change ? { label: token.change, trend: token.trend } : undefined}
                  icon={<TokenImage symbol={token.symbol} localIcon={token.localIcon} imageUrl={token.imageUrl} />}
                  onPress={() => onOpen(token.key)}
                />
              ))}
    </Section>
  );
};

export const SearchPage = (props: SearchPageProps): ReactElement => {
  const empty = props.tokens.length === 0 && props.wallets.length === 0 && props.collections.length === 0;

  return (
    <Screen>
      <SearchField
        value={props.query}
        onChangeText={props.onChangeQuery}
        placeholder='Search tokens, NFTs, and wallets'
        shape='pill'
        autoFocus
        autoCapitalize='none'
        autoCorrect={false}
        returnKeyType='search'
        // The field's own clear button takes over once there is text.
        trailing={props.query.length === 0 && <IconButton icon='close' accessibilityLabel='Close search' onPress={props.onBack} testID='search-close' />}
        testID='search-input'
      />
      {!props.searching && <FavoriteTokens tokens={props.favoriteTokens} onOpen={props.onOpenFavoriteToken} />}
      {!props.searching && <TopTokens topTokens={props.topTokens} onOpen={props.onOpenTopToken} />}
      {props.searching && props.remoteFailed && (
        <View style={styles.section}>
          <InlineAlert tone='warning' title='Couldn’t search all tokens' description='Showing results from your wallet only.' />
          {props.onRetryRemote && <Button label='Try again' tone='secondary' size='compact' fullWidth={false} onPress={props.onRetryRemote} testID='search-retry' />}
        </View>
      )}
      {props.searching && empty && !props.resolving && !props.remoteFailed && (
        <EmptyState title={`No results for "${props.query.trim()}"`} description='Check the spelling or the address, or switch networks.' />
      )}
      {props.searching && props.tokens.length > 0 && (
        <Section title='Tokens' flat>
          {props.tokens.map(token => <TokenRow key={token.key} token={token} onOpen={props.onOpenToken} />)}
        </Section>
      )}
      {props.searching && props.collections.length > 0 && (
        <Section title='NFT Collections' flat>
          {props.collections.map(collection => <CollectionRow key={collection.key} collection={collection} onOpen={props.onOpenCollection} />)}
        </Section>
      )}
      {props.searching && props.wallets.length > 0 && (
        <Section title='Wallets'>
          {props.wallets.map((wallet) => {
            const handlePress = (): void => props.onOpenWallet(wallet.key);

            return wallet.username
              ? (
                  <ListRow
                    key={wallet.key}
                    leading={<Avatar name={wallet.username} />}
                    label={wallet.username}
                    description={formatAddress(wallet.address)}
                    showChevron
                    onPress={handlePress}
                    testID='search-username-result'
                  />
                )
              : (
                  <ListRow
                    key={wallet.key}
                    leading={<Avatar name={ACCOUNT_AVATAR_LABEL} label={ACCOUNT_AVATAR_LABEL} />}
                    label={formatAddress(wallet.address)}
                    description={wallet.caption}
                    showChevron={false}
                    onPress={handlePress}
                    testID='search-account-result'
                  />
                );
          })}
        </Section>
      )}
    </Screen>
  );
};
