import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { NOTIFICATION_OPTIONS, NotificationPreferenceKey, NotificationPreferences } from '../../../domain/preferences';
import { IconName, Switch, Text } from '../../atoms';
import { ListRow, Screen, TopBar } from '../../molecules';
import { styles } from './notification-settings.styles';

export interface NotificationSettingsPageProps {
  values: NotificationPreferences;
  onToggle: (key: NotificationPreferenceKey, value: boolean) => void;
  onBack: () => void;
}

const ICONS: Record<NotificationPreferenceKey, IconName> = {
  notifyTransactions: 'activity',
  notifyDappRequests: 'link',
  notifySecurityAlerts: 'shield',
};

export const NotificationSettingsPage = ({ values, onToggle, onBack }: NotificationSettingsPageProps): ReactElement => (
  <Screen header={<TopBar title='Notifications' onBack={onBack} />}>
    <Text variant='body' color='secondary'>Choose which push notifications Adena sends to this device.</Text>
    <View style={styles.rows}>
      {NOTIFICATION_OPTIONS.map(option => (
        <ListRow
          key={option.key}
          label={option.name}
          description={option.description}
          leadingIcon={ICONS[option.key]}
          trailing={<Switch value={values[option.key]} onValueChange={value => onToggle(option.key, value)} accessibilityLabel={option.name} />}
          testID={`notification-setting-${option.key}`}
        />
      ))}
    </View>
  </Screen>
);
