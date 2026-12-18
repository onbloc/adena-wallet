import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { ComponentType, ReactElement } from 'react';

import { ViewOnlyNoticePage } from '../../components/pages';
import { isWatchAccount } from '../../domain/account';
import { useWalletSnapshot } from '../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../navigation/types';

// Wraps a screen that signs: a view-only selection gets a notice instead of the screen (e.g. reached from a QR scan).
export const requireSigningAccount = <P extends object>(Screen: ComponentType<P>): ComponentType<P> => {
  const Gated = (props: P): ReactElement => {
    const { account } = useWalletSnapshot();
    const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>();

    if (isWatchAccount(account)) {
      const handleSwitchWallet = (): void => navigation.replace('Accounts');

      return <ViewOnlyNoticePage onSwitchWallet={handleSwitchWallet} onBack={navigation.goBack} />;
    }

    return <Screen {...props} />;
  };

  Gated.displayName = `requireSigningAccount(${Screen.displayName ?? Screen.name})`;
  return Gated;
};
