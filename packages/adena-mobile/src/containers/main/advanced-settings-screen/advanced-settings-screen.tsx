import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQueryClient } from '@tanstack/react-query';
import React, { ReactElement } from 'react';

import { AdvancedSettingsPage } from '../../../components/pages';
import { useContainer } from '../../../di/container-provider';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { SessionStatus, useSessionStore } from '../../../stores/session.store';

export const AdvancedSettingsScreen = ({ navigation }: NativeStackScreenProps<MainStackParamList, 'AdvancedSettings'>): ReactElement => {
  const { walletService } = useContainer();
  const { network } = useWalletSnapshot();
  const { setStatus } = useSessionStore();
  const queryClient = useQueryClient();

  const handleLock = (): void => {
    walletService.lock();
    queryClient.clear();
    setStatus(SessionStatus.LOCKED);
  };

  return (
    <AdvancedSettingsPage
      networkName={network.networkName}
      onOpenChangePassword={() => navigation.navigate('ChangePassword')}
      onLock={handleLock}
      onOpenNetworks={() => navigation.navigate('Networks')}
      onOpenAddressBook={() => navigation.navigate('AddressBook')}
      onOpenReset={() => navigation.navigate('ResetWallet')}
      onBack={navigation.goBack}
    />
  );
};
