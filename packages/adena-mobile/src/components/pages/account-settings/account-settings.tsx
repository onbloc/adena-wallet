import React, { ReactElement } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AvatarColor } from '../../../domain/account';
import { spacing } from '../../../theme';
import { Button } from '../../atoms';
import { ListRow, PasswordSheet, PasswordSheetProps, ProfileActionButton, ProfileHeader, SectionLabel } from '../../molecules';
import { useStyles } from './account-settings.styles';

export interface AccountSettingsPageProps {
  name: string;
  address: string;
  sourceLabel: string;
  avatarColor?: AvatarColor;
  avatarPhoto?: string;
  onEditProfile: () => void;
  connectedAppCount: number;
  hasRecoveryPhrase: boolean;
  canRemove: boolean;
  onCopyAddress: () => void;
  // Rows without a handler are hidden (e.g. for a view-only account).
  onOpenConnectedApps?: () => void;
  onOpenRecoveryPhrase?: () => void;
  onRequestRemove: () => void;
  // Removing a signing account is password-gated; a view-only one is confirmed by the caller instead.
  removeSheet?: Omit<PasswordSheetProps, 'title' | 'description' | 'confirmLabel'>;
  onBack: () => void;
}

// Same top as the Search account profile, with the account's own avatar, name and preferences below.
export const AccountSettingsPage = (props: AccountSettingsPageProps): ReactElement => {
  const styles = useStyles();
  const insets = useSafeAreaInsets();

  return (
    <View style={styles.root}>
      <ScrollView keyboardShouldPersistTaps='handled' contentContainerStyle={{ paddingBottom: spacing.space24 }}>
        <ProfileHeader
          address={props.address}
          avatarName={props.name}
          avatarColor={props.avatarColor}
          avatarPhoto={props.avatarPhoto}
          title={props.name}
          caption={props.sourceLabel}
          action={<ProfileActionButton label='Edit profile' onPress={props.onEditProfile} />}
          onCopyAddress={props.onCopyAddress}
          onBack={props.onBack}
        />
        {(props.onOpenConnectedApps || (props.hasRecoveryPhrase && props.onOpenRecoveryPhrase)) && (
          <View style={styles.content}>
            <SectionLabel label='Account preferences' />
            <View style={styles.rows}>
              {props.onOpenConnectedApps && <ListRow label='Manage connections' value={String(props.connectedAppCount)} onPress={props.onOpenConnectedApps} />}
              {props.hasRecoveryPhrase && props.onOpenRecoveryPhrase && <ListRow label='Recovery phrase' onPress={props.onOpenRecoveryPhrase} />}
            </View>
          </View>
        )}
      </ScrollView>
      {props.canRemove && (
        <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.space12 }]}>
          <Button label='Remove account' tone='destructiveText' onPress={props.onRequestRemove} />
        </View>
      )}
      {props.removeSheet && (
        <PasswordSheet
          {...props.removeSheet}
          title='Remove account?'
          description='This removes the account from this device. Imported keys are deleted unless backed up.'
          confirmLabel='Remove'
        />
      )}
    </View>
  );
};
