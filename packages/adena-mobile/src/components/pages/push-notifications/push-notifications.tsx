import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { Button } from '../../atoms';
import { OptionCard, PageHeading, Screen, TopBar } from '../../molecules';
import { styles } from './push-notifications.styles';

export interface PushNotificationsPageProps {
  onEnable: () => void;
  onSkip: () => void;
  onBack?: () => void;
}

// Illustrative only: what Adena notifications look like once they are on.
const SAMPLES = [
  { key: 'received', title: 'You received 100 GNOT', description: 'From g1jg8m…fvsqf5', time: '19m ago' },
  { key: 'confirmed', title: 'Transaction confirmed', description: 'Sent 25 GNOT to g1us84…5anjlj', time: '21m ago' },
  { key: 'dapp', title: 'Connection request', description: 'New request from a dApp', time: '34m ago' },
] as const;

export const PushNotificationsPage = ({ onEnable, onSkip, onBack }: PushNotificationsPageProps): ReactElement => (
  <Screen
    header={(
      <TopBar
        onBack={onBack}
        trailing={<Button label='Skip' tone='tertiary' size='compact' fullWidth={false} onPress={onSkip} testID='notifications-skip' />}
      />
    )}
    footer={<Button label='Enable' onPress={onEnable} testID='notifications-enable' />}
  >
    <PageHeading
      title='Turn on push notifications'
      icon='bell'
      description='Get notified when your transfers and transactions complete, and when a dApp needs your approval.'
    />
    <View style={styles.samples} accessibilityLabel='Sample notifications'>
      {SAMPLES.map(sample => (
        <OptionCard key={sample.key} variant='row' icon='bell' title={sample.title} description={sample.description} trailingLabel={sample.time} />
      ))}
    </View>
  </Screen>
);
