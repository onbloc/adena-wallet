import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { AssetItemView } from '../../view-models';
import { AssetRow } from '../asset-row';
import { TokenImage } from '../token-image';
import { styles } from './chat-asset-list.styles';

export interface ChatAssetListProps {
  items: AssetItemView[];
  // Without it the rows are plain; a looked-up address's tokens have no page of their own here.
  onOpen?: (key: string) => void;
}

// Balances an assistant lookup returned, drawn like the home token list.
export const ChatAssetList = ({ items, onOpen }: ChatAssetListProps): ReactElement => (
  <View style={styles.list} testID='chat-assets'>
    {items.map(asset => (
      <AssetRow
        key={asset.key}
        name={asset.name}
        quantity={asset.quantity}
        value={asset.value}
        change={asset.change ? { label: asset.change, trend: asset.trend } : undefined}
        loading={asset.loading}
        valueLoading={asset.valueLoading}
        icon={<TokenImage symbol={asset.symbol} localIcon={asset.localIcon} imageUrl={asset.imageUrl} />}
        onPress={onOpen ? () => onOpen(asset.key) : undefined}
      />
    ))}
  </View>
);
