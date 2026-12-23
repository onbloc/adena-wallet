import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { Screen, TopBar } from '../../molecules';
import { styles } from './settings.styles';
import { SettingsGroup, SettingsRow } from './settings-group';

// Rows render only when their handler is set.
export interface AdvancedSettingsPageProps {
  networkName: string;
  onOpenChangePassword?: () => void;
  onLock?: () => void;
  onOpenNetworks?: () => void;
  onOpenAddressBook?: () => void;
  onOpenReset?: () => void;
  onBack: () => void;
}

// Less frequent wallet settings; the destructive reset sits apart at the end.
export const AdvancedSettingsPage = (props: AdvancedSettingsPageProps): ReactElement => (
  <Screen header={<TopBar title='Advanced' onBack={props.onBack} />}>
    <View style={styles.groups}>
      <SettingsGroup>
        {props.onOpenChangePassword && <SettingsRow label='Change password' onPress={props.onOpenChangePassword} />}
        {props.onLock && <SettingsRow label='Lock wallet' onPress={props.onLock} />}
        {props.onOpenNetworks && <SettingsRow label='Networks' value={props.networkName} onPress={props.onOpenNetworks} />}
        {props.onOpenAddressBook && <SettingsRow label='Address book' onPress={props.onOpenAddressBook} />}
      </SettingsGroup>
      {props.onOpenReset && (
        <SettingsGroup>
          <SettingsRow label='Reset wallet' destructive onPress={props.onOpenReset} />
        </SettingsGroup>
      )}
    </View>
  </Screen>
);
