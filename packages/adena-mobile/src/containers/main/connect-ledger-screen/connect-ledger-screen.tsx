import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement } from 'react';

import { useContainer } from '../../../di/container-provider';
import { useWhenOnTop } from '../../../hooks/use-when-on-top';
import { MainStackParamList } from '../../../navigation/types';
import { LedgerAccountsInput } from '../../../services/wallet.service';
import { useSessionStore } from '../../../stores/session.store';
import { useToastStore } from '../../../stores/toast.store';
import { LedgerConnectFlow } from '../../ledger/ledger-connect-flow';

// "Add wallet > Hardware": adds the picked Ledger accounts to the unlocked wallet.
export const ConnectLedgerScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'ConnectLedger'>): ReactElement => {
  const whenOnTop = useWhenOnTop(navigation, route.key, { relative: true });
  const { walletService, accountService } = useContainer();
  const bumpRevision = useSessionStore(state => state.bumpRevision);
  const showToast = useToastStore(state => state.show);

  const handleSubmit = async (input: LedgerAccountsInput): Promise<void> => {
    // Not selected yet: a dApp request opened meanwhile stays bound to the current account.
    const added = await walletService.addLedgerAccounts(input, { select: false });

    bumpRevision();
    showToast(added.length === 1 ? `${added[0].name} added` : `${added.length} Ledger accounts added`, 'success');
    whenOnTop(() => {
      if (added[0]) {
        accountService.selectAccount(added[0].id);
        bumpRevision();
      }

      navigation.goBack();
    });
  };

  return <LedgerConnectFlow isExisting={publicKey => accountService.isDuplicatePublicKey(publicKey)} onSubmit={handleSubmit} onBack={navigation.goBack} />;
};
