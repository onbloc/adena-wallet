import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { AvatarColor } from '../../../domain/account';
import { formatAddress } from '../../../utils/address';
import { Avatar, Button, Text } from '../../atoms';
import { Screen, TopBar } from '../../molecules';
import { SettingsRow } from '../settings/settings-group';
import { useStyles } from './account-settings.styles';
import { RemoveWalletSheets, RemoveWalletSheetsProps } from './remove-wallet-sheets';

// Action rows render only when their handler is set.
export interface AccountSettingsPageProps {
  name: string;
  address: string;
  avatarColor?: AvatarColor;
  avatarPhoto?: string;
  onEditProfile?: () => void;
  // Apps connected to this account.
  connectedAppCount: number;
  onOpenConnectedApps?: () => void;
  // The last signing account cannot be removed.
  canRemove: boolean;
  onRequestRemove?: () => void;
  // Removal of a signing account; a view-only one is confirmed by the caller instead.
  removal?: RemoveWalletSheetsProps;
  onBack: () => void;
}

export const AccountSettingsPage = (props: AccountSettingsPageProps): ReactElement => {
  const styles = useStyles();

  return (
    <Screen
      header={<TopBar title={props.name} onBack={props.onBack} />}
      footer={props.canRemove && props.onRequestRemove
        ? <Button label='Remove wallet' tone='destructiveTint' onPress={props.onRequestRemove} testID='account-remove' />
        : undefined}
    >
      <View style={styles.identity}>
        <Avatar name={props.name} color={props.avatarColor} imageUri={props.avatarPhoto} size={56} />
        <View style={styles.texts}>
          <Text variant='row' numberOfLines={1}>{props.name}</Text>
          <Text variant='meta' color='secondary' numberOfLines={1} accessibilityLabel={props.address}>{formatAddress(props.address)}</Text>
        </View>
      </View>
      {props.onEditProfile && <Button label='Edit profile' tone='secondary' onPress={props.onEditProfile} />}
      {props.onOpenConnectedApps && (
        <SettingsRow icon='globe' label='Connections' value={String(props.connectedAppCount)} standalone onPress={props.onOpenConnectedApps} />
      )}
      {props.removal && <RemoveWalletSheets {...props.removal} />}
    </Screen>
  );
};
