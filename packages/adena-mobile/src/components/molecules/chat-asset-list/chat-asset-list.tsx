import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { formatAddress } from '../../../utils/address';
import { Text } from '../../atoms';
import { AssetItemView, ChatAssetOwner } from '../../view-models';
import { AssetRow } from '../asset-row';
import { TokenImage } from '../token-image';
import { styles } from './chat-asset-list.styles';

export interface ChatAssetListProps {
  items: AssetItemView[];
  // Whose balances these are, shown above the rows.
  owner?: ChatAssetOwner;
  // Without it the rows are plain; a looked-up address's tokens have no page of their own here.
  onOpen?: (key: string) => void;
}

// Whose lookup a chat card shows: the account name and a shortened address, or the address alone.
export const ChatOwnerLabel = ({ owner, testID }: { owner: ChatAssetOwner; testID?: string }): ReactElement => (
  <Text variant='meta' color='secondary' testID={testID}>
    {owner.name ? `${owner.name} · ${formatAddress(owner.address)}` : formatAddress(owner.address)}
  </Text>
);

// Balances an assistant lookup returned, drawn like the home token list.
export const ChatAssetList = ({ items, owner, onOpen }: ChatAssetListProps): ReactElement => (
  <View style={styles.list} testID='chat-assets'>
    {owner && <ChatOwnerLabel owner={owner} testID='chat-assets-owner' />}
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
        onPress={onOpen ? (): void => onOpen(asset.key) : undefined}
      />
    ))}
  </View>
);
