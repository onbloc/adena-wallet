import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { Button, IconName, Switch, Text } from '../../atoms';
import { InlineAlert, ListRow, Screen, TopBar } from '../../molecules';
import { styles } from './notification-settings.styles';

export interface NotificationTopicView {
  topic: string;
  title: string;
  description: string;
  icon: IconName;
  value: boolean;
}

export interface NotificationSettingsPageProps {
  enabled: boolean;
  topics: NotificationTopicView[];
  // Shown above the switches, e.g. when the OS permission is denied.
  alert?: { title: string; description?: string };
  // Offered with the alert when the fix is in the system settings.
  onOpenSystemSettings?: () => void;
  onToggleEnabled: (value: boolean) => void;
  onToggleTopic: (topic: string, value: boolean) => void;
  onBack: () => void;
}

// Master switch plus one switch per topic; topics stay visible but locked while it is off.
export const NotificationSettingsPage = (props: NotificationSettingsPageProps): ReactElement => (
  <Screen header={<TopBar title='Notifications' onBack={props.onBack} />}>
    <Text variant='body' color='secondary'>Choose which push notifications Adena sends to this device.</Text>
    {props.alert && <InlineAlert tone='warning' title={props.alert.title} description={props.alert.description} />}
    {props.alert && props.onOpenSystemSettings && (
      <Button label='Open settings' tone='secondary' size='compact' onPress={props.onOpenSystemSettings} />
    )}
    <View style={styles.rows}>
      <ListRow
        label='Allow notifications'
        leadingIcon='bell'
        trailing={<Switch value={props.enabled} onValueChange={props.onToggleEnabled} accessibilityLabel='Allow notifications' />}
        testID='notification-setting-enabled'
      />
      {props.topics.map(topic => (
        <ListRow
          key={topic.topic}
          label={topic.title}
          description={topic.description}
          leadingIcon={topic.icon}
          trailing={(
            <Switch
              value={topic.value}
              disabled={!props.enabled}
              onValueChange={value => props.onToggleTopic(topic.topic, value)}
              accessibilityLabel={topic.title}
            />
          )}
          testID={`notification-setting-${topic.topic}`}
        />
      ))}
    </View>
  </Screen>
);
