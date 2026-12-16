import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { Text } from '../../atoms';
import { NftCardView } from '../../view-models';
import { NftCard } from '../nft-card';
import { styles } from './chat-nft-grid.styles';

// Same three columns as the NFT collection screen.
const COLUMNS = 3;

export interface ChatNftGridProps {
  items: NftCardView[];
  // NFTs of the lookup that are not drawn.
  more?: number;
  imageRetryKey?: string | number;
  onOpen: (key: string) => void;
}

const toRows = (items: NftCardView[]): NftCardView[][] =>
  Array.from({ length: Math.ceil(items.length / COLUMNS) }, (_, index) => items.slice(index * COLUMNS, (index + 1) * COLUMNS));

// NFTs an assistant lookup returned, drawn like the app's own NFT grid.
export const ChatNftGrid = ({ items, more = 0, imageRetryKey, onOpen }: ChatNftGridProps): ReactElement => (
  <View style={styles.grid} testID='chat-nfts'>
    {toRows(items).map(row => (
      <View key={row[0].key} style={styles.row}>
        {row.map(item => (
          <View key={item.key} style={styles.cell}>
            <NftCard
              compact
              title={item.title}
              subtitle={item.subtitle}
              imageUri={item.imageUri}
              imageLoading={item.imageLoading}
              imageRetryKey={imageRetryKey}
              onPress={item.openable === false ? undefined : (): void => onOpen(item.key)}
            />
          </View>
        ))}
        {/* Fillers keep the last row on the same column grid. */}
        {Array.from({ length: COLUMNS - row.length }, (_, index) => <View key={`filler-${index}`} style={styles.cell} />)}
      </View>
    ))}
    {more > 0 && <Text variant='meta' color='secondary'>{`+${more} more`}</Text>}
  </View>
);
