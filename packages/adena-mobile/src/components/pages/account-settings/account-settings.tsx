import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { AvatarColor } from '../../../domain/account';
import { formatAddress } from '../../../utils/address';
import { Avatar, Button, IconButton, Text } from '../../atoms';
import { PasswordSheet, PasswordSheetProps, Screen, TopBar } from '../../molecules';
import { SettingsRow } from '../settings/settings-group';
import { useStyles } from './account-settings.styles';

// Action rows render only when their handler is set.
export interface AccountSettingsPageProps {
  name: string;
  address: string;
  sourceLabel: string;
  avatarColor?: AvatarColor;
  avatarPhoto?: string;
  onEditProfile?: () => void;
  connectedAppCount: number;
  hasRecoveryPhrase: boolean;
  canRemove: boolean;
  onCopyAddress?: () => void;
  onOpenConnectedApps?: () => void;
  onOpenRecoveryPhrase?: () => void;
  onRequestRemove?: () => void;
  // Removing a signing account is password-gated; a view-only one is confirmed by the caller instead.
  removeSheet?: Omit<PasswordSheetProps, 'title' | 'description' | 'confirmLabel'>;
  onBack: () => void;
}

export const AccountSettingsPage = (props: AccountSettingsPageProps): ReactElement => {
  const styles = useStyles();

  return (
    <Screen
      header={<TopBar title={props.name} onBack={props.onBack} />}
      footer={props.canRemove && props.onRequestRemove
        ? <Button label='Remove account' tone='destructiveText' style={styles.remove} onPress={props.onRequestRemove} />
        : undefined}
    >
      <View style={styles.identity}>
        <Avatar name={props.name} color={props.avatarColor} imageUri={props.avatarPhoto} size={56} />
        <View style={styles.texts}>
          <Text variant='row' numberOfLines={1}>{props.name}</Text>
          <View style={styles.addressRow}>
            <Text variant='meta' color='secondary' numberOfLines={1} accessibilityLabel={props.address}>{formatAddress(props.address)}</Text>
            {props.onCopyAddress && <IconButton icon='copy' accessibilityLabel='Copy address' size={28} onPress={props.onCopyAddress} />}
          </View>
          <Text variant='meta' color='secondary' numberOfLines={1}>{props.sourceLabel}</Text>
        </View>
      </View>
      {props.onEditProfile && <Button label='Edit profile' tone='secondary' onPress={props.onEditProfile} />}
      <View>
        {props.onOpenConnectedApps && (
          <SettingsRow icon='globe' label='Connections' value={String(props.connectedAppCount)} onPress={props.onOpenConnectedApps} />
        )}
        {props.hasRecoveryPhrase && props.onOpenRecoveryPhrase && (
          <SettingsRow icon='key' label='Recovery phrase' onPress={props.onOpenRecoveryPhrase} />
        )}
      </View>
      {props.removeSheet && (
        <PasswordSheet
          {...props.removeSheet}
          title='Remove account?'
          description='This removes the account from this device. Imported keys are deleted unless backed up.'
          confirmLabel='Remove'
        />
      )}
    </Screen>
  );
};
