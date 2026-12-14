import React, { ReactElement } from 'react';
import { Pressable, View } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Button, Icon, Text } from '../../atoms';
import { NftImage, Screen, TopBar } from '../../molecules';
import { useStyles } from './nft-detail.styles';

export interface NftDetailPageProps {
  name: string;
  collectionName: string;
  // Secondary line of the collection row, e.g. the realm path.
  collectionDescription?: string;
  imageUri?: string | null;
  imageLoading: boolean;
  description?: string;
  rows: { label: string; value: string }[];
  traits: { label: string; value: string }[];
  onOpenCollection?: () => void;
  onSend?: () => void;
  onBack: () => void;
}

// Traits can repeat, so each key carries its occurrence count.
const traitKeys = <T extends { label: string; value: string }>(traits: T[]): { key: string; trait: T }[] => {
  const seen = new Map<string, number>();

  return traits.map((trait) => {
    const base = `${trait.label}:${trait.value}`;
    const count = seen.get(base) ?? 0;

    seen.set(base, count + 1);
    return { key: `${base}:${count}`, trait };
  });
};

// Full-width artwork above the name and collection row, then description, detail rows and traits.
export const NftDetailPage = ({
  name,
  collectionName,
  collectionDescription,
  imageUri,
  imageLoading,
  description,
  rows,
  traits,
  onOpenCollection,
  onSend,
  onBack,
}: NftDetailPageProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const collectionTexts = (
    <View style={styles.collectionTexts}>
      <Text variant='row' numberOfLines={2}>{collectionName}</Text>
      {collectionDescription && <Text variant='meta' color='secondary' numberOfLines={1}>{collectionDescription}</Text>}
    </View>
  );

  return (
    <Screen header={<TopBar onBack={onBack} />} footer={onSend && <Button label='Send' onPress={onSend} />}>
      <View style={styles.hero}>
        <View style={styles.image}>
          <NftImage uri={imageUri} loading={imageLoading} />
        </View>
        <View style={styles.heroTexts}>
          <Text variant='title' numberOfLines={3} accessibilityRole='header'>{name}</Text>
          {onOpenCollection
            ? (
                <Pressable
                  accessibilityRole='button'
                  accessibilityLabel={[collectionName, collectionDescription].filter(Boolean).join(', ')}
                  onPress={onOpenCollection}
                  style={({ pressed }) => [styles.collection, pressed && styles.pressed]}
                >
                  {collectionTexts}
                  <Icon name='chevronRight' size={20} color={colors.icon.primary} />
                </Pressable>
              )
            : <View style={styles.collection}>{collectionTexts}</View>}
        </View>
      </View>
      {description && <Text variant='body' color='secondary'>{description}</Text>}
      {rows.length > 0 && (
        <View>
          {rows.map(row => (
            <View key={row.label} style={styles.row}>
              <Text variant='row'>{row.label}</Text>
              <Text variant='meta' color='secondary' tabular selectable numberOfLines={1} style={styles.rowValue}>{row.value}</Text>
            </View>
          ))}
        </View>
      )}
      {traits.length > 0 && (
        <View style={styles.traitsSection}>
          <Text variant='section' accessibilityRole='header'>Traits</Text>
          <View style={styles.traits}>
            {traitKeys(traits).map(({ key, trait }) => (
              <View key={key} style={styles.trait}>
                <Text variant='meta' color='secondary'>{trait.label}</Text>
                <Text variant='meta'>{trait.value}</Text>
              </View>
            ))}
          </View>
        </View>
      )}
    </Screen>
  );
};
