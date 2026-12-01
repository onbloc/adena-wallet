import React, { ReactElement } from 'react';
import { Pressable, View } from 'react-native';

import { Text } from '../../atoms';
import { NftImage } from '../nft-image';
import { styles } from './nft-card.styles';

export interface NftCardProps {
  title: string;
  subtitle?: string;
  imageUri?: string | null;
  imageLoading?: boolean;
  imageRetryKey?: string | number;
  // Dense grids lead with a small subtitle label above an emphasized title.
  compact?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
}

export const NftCard = ({ title, subtitle, imageUri, imageLoading, imageRetryKey, compact = false, onPress, onLongPress }: NftCardProps): ReactElement => (
  <Pressable
    accessibilityRole='button'
    accessibilityLabel={compact && subtitle ? `${subtitle} ${title}` : title}
    onPress={onPress}
    onLongPress={onLongPress}
    style={styles.card}
  >
    <NftImage uri={imageUri} loading={imageLoading} retryKey={imageRetryKey} />
    {compact
      ? (
          <View style={styles.texts}>
            {subtitle && <Text variant='meta' numberOfLines={1}>{subtitle}</Text>}
            <Text variant='row' numberOfLines={1}>{title}</Text>
          </View>
        )
      : (
          <View style={styles.texts}>
            <Text variant='row' numberOfLines={1}>{title}</Text>
            {subtitle && <Text variant='meta' color='secondary' numberOfLines={1}>{subtitle}</Text>}
          </View>
        )}
  </Pressable>
);
