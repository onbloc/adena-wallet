import React, { ReactElement } from 'react';
import { Pressable, View } from 'react-native';

import { HapticKind } from '../../../domain/haptics';
import { useHaptics } from '../../../hooks/use-haptics';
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
  // Artwork only, as on the wallet home grid; the title stays the accessibility label and labels a missing image.
  imageOnly?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
}

export const NftCard = ({ title, subtitle, imageUri, imageLoading, imageRetryKey, compact = false, imageOnly = false, onPress, onLongPress }: NftCardProps): ReactElement => {
  const playHaptic = useHaptics();

  // A long press opens a menu, so it gets the tap that confirms the hold.
  const handleLongPress = onLongPress && ((): void => {
    playHaptic(HapticKind.IMPACT);
    onLongPress();
  });

  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={compact && subtitle ? `${subtitle} ${title}` : title}
      onPress={onPress}
      onLongPress={handleLongPress}
      style={[styles.card, compact && styles.compact]}
    >
      <NftImage uri={imageUri} loading={imageLoading} retryKey={imageRetryKey} placeholderLabel={imageOnly ? title : undefined} />
      {!imageOnly && (compact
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
          ))}
    </Pressable>
  );
};
