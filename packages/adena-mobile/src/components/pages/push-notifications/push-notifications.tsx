import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { FEATURES } from '../../../config/features';
import { Button } from '../../atoms';
import { OptionCard, PageHeading, Screen, TopBar, TopBarTextButton } from '../../molecules';

export interface PushNotificationsPageProps {
  onEnable: () => void;
  onSkip: () => void;
}

// Illustrative only: what Adena notifications look like once they are on.
const getSamples = (): { key: string; title: string; description: string; time: string }[] => [
  ...(FEATURES.swap ? [{ key: 'swap', title: 'You swapped GNOT for GNS', description: 'Swapped 10 GNOT for 23.5 GNS', time: '19m ago' }] : []),
  { key: 'received', title: 'You received GNOT', description: 'Received 100 GNOT', time: '21m ago' },
  { key: 'request', title: 'dApp request', description: `New request from ${FEATURES.swap ? 'GnoSwap' : 'Gno.land'}`, time: '34m ago' },
];

export const PushNotificationsPage = ({ onEnable, onSkip }: PushNotificationsPageProps): ReactElement => (
  <Screen
    header={(
      <TopBar trailing={<TopBarTextButton label='Skip' onPress={onSkip} testID='notifications-skip' />} />
    )}
    footer={<Button label='Enable' onPress={onEnable} testID='notifications-enable' />}
  >
    <PageHeading
      title='Turn on push notifications'
      icon='bell'
      description={FEATURES.swap ? 'Get notified when your transfers, swaps, and approvals complete.' : 'Get notified when your transfers and approvals complete.'}
    />
    <View accessibilityLabel='Sample notifications'>
      {getSamples().map(sample => (
        <OptionCard key={sample.key} variant='row' icon='bell' title={sample.title} description={sample.description} trailingLabel={sample.time} />
      ))}
    </View>
  </Screen>
);
