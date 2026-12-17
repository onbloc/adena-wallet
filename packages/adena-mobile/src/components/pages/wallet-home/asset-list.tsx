import React, { ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';

import { spacing } from '../../../theme';
import { AssetRow, AssetRowSkeleton, TokenImage } from '../../molecules';
import { AssetItemView } from '../../view-models';

const styles = StyleSheet.create({ list: { gap: spacing.space8 } });

export const AssetListSkeleton = ({ count }: { count: number }): ReactElement => (
  <View accessibilityLabel='Loading tokens' accessibilityState={{ busy: true }} style={styles.list}>
    {Array.from({ length: count }, (_, index) => <AssetRowSkeleton key={index} />)}
  </View>
);

export interface AssetListProps {
  assets: AssetItemView[];
  onOpen: (key: string) => void;
  // Hidden token rows show the quantity only.
  quantityOnly?: boolean;
  testID?: string;
}

export const AssetList = ({ assets, onOpen, quantityOnly = false, testID }: AssetListProps): ReactElement => (
  <View style={styles.list} testID={testID}>
    {assets.map((asset) => {
      const handlePress = (): void => onOpen(asset.key);

      return (
        <AssetRow
          key={asset.key}
          name={asset.name}
          quantity={asset.quantity}
          value={quantityOnly ? undefined : asset.value}
          change={!quantityOnly && asset.change ? { label: asset.change, trend: asset.trend } : undefined}
          loading={asset.loading}
          valueLoading={!quantityOnly && asset.valueLoading}
          compact={quantityOnly}
          icon={<TokenImage symbol={asset.symbol} localIcon={asset.localIcon} imageUrl={asset.imageUrl} />}
          onPress={handlePress}
        />
      );
    })}
  </View>
);
