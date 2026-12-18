import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement } from 'react';

import { AFTER_WALLET_SETUP } from '../../../navigation/onboarding-routes';
import { OnboardingStackParamList } from '../../../navigation/types';
import { LedgerAccountsInput } from '../../../services/wallet.service';
import { useOnboardingStore } from '../../../stores/onboarding.store';
import { LedgerConnectFlow } from '../../ledger/ledger-connect-flow';

// No wallet exists yet: the picked accounts wait in the onboarding store until the password is set.
export const ConnectLedgerScreen = ({ navigation }: NativeStackScreenProps<OnboardingStackParamList, 'ConnectLedger'>): ReactElement => {
  const setLedger = useOnboardingStore(state => state.setLedger);

  const handleSubmit = (input: LedgerAccountsInput): void => {
    setLedger(input);
    navigation.navigate(AFTER_WALLET_SETUP);
  };

  return <LedgerConnectFlow isExisting={() => false} onSubmit={handleSubmit} onBack={navigation.goBack} />;
};
