import React, { ReactElement } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';

import { AvatarColor } from '../../../domain/account';
import { formatAddress } from '../../../utils/address';
import { Button, Text } from '../../atoms';
import { SheetFrame, SheetMenuRow, WalletAvatar } from '../../molecules';
import { useStyles } from './accounts.styles';

export interface AccountListItem {
  id: string;
  name: string;
  address: string;
  viewOnly?: boolean;
  // Formatted balance on the current network; omitted while loading or unavailable.
  balance?: string;
  avatarColor?: AvatarColor;
  avatarPhoto?: string;
}

export interface AccountsPageProps {
  current: AccountListItem | null;
  // Every other account, in wallet order.
  accounts: AccountListItem[];
  onSelect: (accountId: string) => void;
  onAddWallet: () => void;
  onOpenWalletSettings: () => void;
}

// The rows scroll once they would push the sheet past this share of the window.
const MAX_LIST_RATIO = 0.4;
const ROW_HEIGHT = 69;

// "Switch wallet" sheet: the current wallet centered, the others as rows, then Add wallet.
export const AccountsPage = ({ current, accounts, onSelect, onAddWallet, onOpenWalletSettings }: AccountsPageProps): ReactElement => {
  const styles = useStyles();
  const { height } = useWindowDimensions();

  return (
    <SheetFrame title='Switch wallet'>
      {current && (
        <View style={styles.current} testID='accounts-current'>
          <WalletAvatar name={current.name} size={32} color={current.avatarColor} imageUri={current.avatarPhoto} viewOnly={current.viewOnly} />
          <Text variant='title' numberOfLines={1} align='center'>{current.name}</Text>
          <Text variant='meta' color='secondary' align='center'>{formatAddress(current.address)}</Text>
        </View>
      )}
      <ScrollView style={{ maxHeight: height * MAX_LIST_RATIO }} contentContainerStyle={styles.list} bounces={false} keyboardShouldPersistTaps='handled'>
        {accounts.map((account) => {
          const handlePress = (): void => onSelect(account.id);

          return (
            <SheetMenuRow
              key={account.id}
              testID={`account-${account.id}`}
              leading={<WalletAvatar name={account.name} size={24} color={account.avatarColor} imageUri={account.avatarPhoto} viewOnly={account.viewOnly} />}
              label={account.name}
              description={formatAddress(account.address)}
              value={account.balance}
              minHeight={ROW_HEIGHT}
              onPress={handlePress}
            />
          );
        })}
        <SheetMenuRow icon='plusCircle' label='Add wallet' minHeight={ROW_HEIGHT} onPress={onAddWallet} testID='accounts-add' />
      </ScrollView>
      <Button label='Wallet settings' tone='secondary' onPress={onOpenWalletSettings} style={styles.settings} testID='accounts-settings' />
    </SheetFrame>
  );
};
