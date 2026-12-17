import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useState } from 'react';

import { ConnectedAppsPage } from '../../../components/pages';
import { useContainer } from '../../../di/container-provider';
import { ConnectedApp } from '../../../domain/dapp';
import { MainStackParamList } from '../../../navigation/types';

export const ConnectedAppsScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'ConnectedApps'>): ReactElement => {
  const accountId = route.params?.accountId;
  const { connectedAppService } = useContainer();
  // An account's list shows and disconnects only that account's connections.
  const load = (): ConnectedApp[] => connectedAppService.getConnectedApps().filter(app => accountId === undefined || app.accountId === accountId);
  const [apps, setApps] = useState(load);

  const handleDisconnect = (origin: string): void => {
    connectedAppService.disconnect(origin, accountId);
    setApps(load());
  };

  const handleDisconnectAll = (): void => {
    new Set(apps.map(app => app.origin)).forEach(origin => connectedAppService.disconnect(origin, accountId));
    setApps(load());
  };

  // One row per origin: an origin is stored per account and network, and Disconnect revokes all of them.
  const origins = [...new Set(apps.map(app => app.origin))];
  const items = origins.map(origin => ({ origin, name: apps.find(app => app.origin === origin)?.name ?? origin }));

  return (
    <ConnectedAppsPage
      apps={items}
      onDisconnect={handleDisconnect}
      onDisconnectAll={handleDisconnectAll}
      onBack={navigation.goBack}
    />
  );
};
