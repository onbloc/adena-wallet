import React, { ReactElement, useEffect, useState } from 'react';
import { Modal } from 'react-native';

import { SheetPresentation } from '../../components/molecules';
import { LedgerSignSheet } from '../../components/pages/ledger';
import { useContainer } from '../../di/container-provider';
import { LedgerActivity, LedgerPhase } from '../../services/ledger.service';

// "Confirm on your Ledger" over whatever screen asked for the signature (send, NFT, swap, dApp request), so those
// flows need no Ledger handling of their own. Cancel rejects the pending signature with nothing signed.
export const LedgerSignHost = (): ReactElement | null => {
  const { ledgerService } = useContainer();
  const [activity, setActivity] = useState<LedgerActivity>(() => ledgerService.getActivity());

  useEffect(() => {
    setActivity(ledgerService.getActivity());
    return ledgerService.onActivity(setActivity);
  }, [ledgerService]);

  if (activity.phase === LedgerPhase.IDLE) {
    return null;
  }

  const cancel = (): void => ledgerService.cancel();

  return (
    <Modal visible transparent animationType='none' statusBarTranslucent onRequestClose={cancel}>
      <SheetPresentation dismissible={false} onDismiss={cancel}>
        <LedgerSignSheet stage={activity.phase} accountName={activity.accountName} locked={activity.locked} onCancel={cancel} />
      </SheetPresentation>
    </Modal>
  );
};
