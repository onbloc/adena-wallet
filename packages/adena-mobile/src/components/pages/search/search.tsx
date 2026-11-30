import React, { ReactElement, ReactNode } from 'react';
import { View } from 'react-native';

import { LocalTokenIcon } from '../../../domain/token';
import { formatAddress } from '../../../utils/address';
import { Avatar, Skeleton, Text } from '../../atoms';
import { EmptyState, InlineAlert, ListRow, NftImage, Screen, SearchField, Tabs, TokenImage, TopBar } from '../../molecules';
import { styles } from './search.styles';

export interface SearchTokenView {
  key: string;
  name: string;
  symbol: string;
  localIcon?: LocalTokenIcon;
  imageUrl?: string;
  // e.g. "GNOT" or "GNOT · Not added".
  caption: string;
  // Trailing figure, e.g. "3d ago" or "119 transfers".
  value?: string;
}

export interface SearchWalletView {
  key: string;
  address: string;
  // e.g. "Your account · Main" or "Contact · Alice".
  caption: string;
}

export interface SearchCollectionView {
  key: string;
  name: string;
  caption: string;
  imageUri?: string | null;
  imageLoading: boolean;
  // Curated collection logo, used when there is no item image.
  logoUrl?: string;
  value?: string;
}

export interface ExploreSection<T> {
  items: T[];
  loading: boolean;
  error?: string;
}

export type ExploreTab = 'tokens' | 'nfts';

export interface SearchExploreView {
  supported: boolean;
  tab: ExploreTab;
  newlyAdded: ExploreSection<SearchTokenView>;
  mostActive: ExploreSection<SearchTokenView>;
  justMinted: ExploreSection<SearchCollectionView>;
  rising: ExploreSection<SearchCollectionView>;
}

export interface SearchPageProps {
  query: string;
  onChangeQuery: (value: string) => void;
  // False while the input is empty, so the page shows the explore lists instead of results.
  searching: boolean;
  tokens: SearchTokenView[];
  wallets: SearchWalletView[];
  collections: SearchCollectionView[];
  explore: SearchExploreView;
  onExploreTabChange: (tab: ExploreTab) => void;
  onOpenToken: (key: string) => void;
  onOpenWallet: (key: string) => void;
  onOpenCollection: (key: string) => void;
  onOpenExploreToken: (key: string) => void;
  onOpenExploreCollection: (key: string) => void;
  onBack: () => void;
}

const ACCOUNT_AVATAR_LABEL = 'Acc';
const SKELETON_ROWS = 3;

const Section = ({ title, children }: { title: string; children: ReactNode }): ReactElement => (
  <View style={styles.section}>
    <Text variant='section' accessibilityRole='header'>{title}</Text>
    {children}
  </View>
);

const TokenRow = ({ token, onOpen }: { token: SearchTokenView; onOpen: (key: string) => void }): ReactElement => {
  const handlePress = (): void => onOpen(token.key);

  return (
    <ListRow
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
    <ListRow
      leading={collection.imageUri || collection.imageLoading
        ? <View style={styles.collectionThumbnail}><NftImage uri={collection.imageUri} loading={collection.imageLoading} /></View>
        : collection.logoUrl
          ? <TokenImage symbol={collection.name} imageUrl={collection.logoUrl} />
          : <Avatar name={collection.name} />}
      label={collection.name}
      description={collection.caption}
      value={collection.value}
      onPress={handlePress}
    />
  );
};

const ExploreList = <T,>({ title, section, empty, renderItem }: {
  title: string;
  section: ExploreSection<T>;
  empty: string;
  renderItem: (item: T) => ReactElement;
}): ReactElement => (
  <Section title={title}>
    {section.loading
      ? (
          <View accessibilityLabel={`Loading ${title}`} accessibilityState={{ busy: true }} style={styles.section}>
            {Array.from({ length: SKELETON_ROWS }, (_, index) => <Skeleton key={index} height={48} />)}
          </View>
        )
      : section.error
        ? <InlineAlert tone='error' title={`Unable to load ${title.toLowerCase()}`} description={section.error} />
        : section.items.length === 0
          ? <Text variant='meta' color='secondary'>{empty}</Text>
          : section.items.map(renderItem)}
  </Section>
);

const Explore = (props: SearchPageProps): ReactElement => {
  const { explore } = props;

  if (!explore.supported) {
    return <EmptyState title='Search tokens and accounts' description='Find tokens and NFT collections by name or symbol, or look up any account by its address.' />;
  }

  const renderToken = (token: SearchTokenView): ReactElement => <TokenRow key={token.key} token={token} onOpen={props.onOpenExploreToken} />;
  const renderCollection = (collection: SearchCollectionView): ReactElement =>
    <CollectionRow key={collection.key} collection={collection} onOpen={props.onOpenExploreCollection} />;

  return (
    <>
      <Tabs items={[{ key: 'tokens', label: 'Tokens' }, { key: 'nfts', label: 'NFTs' }]} selected={explore.tab} onSelect={props.onExploreTabChange} />
      {explore.tab === 'tokens' && (
        <>
          <ExploreList title='Most active · 24h' section={explore.mostActive} empty='No token activity in the last 24h' renderItem={renderToken} />
          <ExploreList title='Newly added' section={explore.newlyAdded} empty='No tokens added yet' renderItem={renderToken} />
        </>
      )}
      {explore.tab === 'nfts' && (
        <>
          <ExploreList title='Rising · 24h' section={explore.rising} empty='No collection activity in the last 24h' renderItem={renderCollection} />
          <ExploreList title='Just minted' section={explore.justMinted} empty='No recent mints' renderItem={renderCollection} />
        </>
      )}
    </>
  );
};

export const SearchPage = (props: SearchPageProps): ReactElement => {
  const empty = props.tokens.length === 0 && props.wallets.length === 0 && props.collections.length === 0;

  return (
    <Screen header={<TopBar title='Search' onBack={props.onBack} />}>
      <SearchField
        value={props.query}
        onChangeText={props.onChangeQuery}
        placeholder='Tokens, collections or address'
        autoFocus
        autoCapitalize='none'
        autoCorrect={false}
        returnKeyType='search'
        testID='search-input'
      />
      {!props.searching && <Explore {...props} />}
      {props.searching && empty && (
        <EmptyState title={`No results for "${props.query.trim()}"`} description='Check the spelling or the address, or switch networks.' />
      )}
      {props.searching && props.wallets.length > 0 && (
        <Section title='Accounts'>
          {props.wallets.map((wallet) => {
            const handlePress = (): void => props.onOpenWallet(wallet.key);

            return (
              <ListRow
                key={wallet.key}
                leading={<Avatar name={ACCOUNT_AVATAR_LABEL} label={ACCOUNT_AVATAR_LABEL} />}
                label={formatAddress(wallet.address)}
                description={wallet.caption}
                onPress={handlePress}
                testID='search-account-result'
              />
            );
          })}
        </Section>
      )}
      {props.searching && props.tokens.length > 0 && (
        <Section title='Tokens'>
          {props.tokens.map(token => <TokenRow key={token.key} token={token} onOpen={props.onOpenToken} />)}
        </Section>
      )}
      {props.searching && props.collections.length > 0 && (
        <Section title='NFT collections'>
          {props.collections.map(collection => <CollectionRow key={collection.key} collection={collection} onOpen={props.onOpenCollection} />)}
        </Section>
      )}
    </Screen>
  );
};
