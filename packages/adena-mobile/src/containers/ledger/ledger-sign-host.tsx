import React, { ReactElement, useCallback, useSyncExternalStore } from 'react';
import { Modal, Platform, StyleSheet, View } from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';

import { SheetPresentation } from '../../components/molecules';
import { LedgerSignSheet } from '../../components/pages/ledger';
import { useContainer } from '../../di/container-provider';
import { LedgerActivity, LedgerPhase } from '../../services/ledger.service';
import { protectModalWindow } from '../../utils/modal-window-protection';

// "Confirm on your Ledger" over whatever screen asked for the signature (send, NFT, swap, dApp request), so those
// flows need no Ledger handling of their own. Cancel rejects the pending signature with nothing signed.
export const LedgerSignHost = (): ReactElement | null => {
  const { ledgerService } = useContainer();
  const subscribe = useCallback((listener: () => void) => ledgerService.onActivity(listener), [ledgerService]);
  const activity: LedgerActivity = useSyncExternalStore(subscribe, () => ledgerService.getActivity());

  if (activity.phase === LedgerPhase.IDLE) {
    return null;
  }

  const cancel = (): void => ledgerService.cancel();
  const sheet = (
    <SheetPresentation dismissible={false} onDismiss={cancel}>
      <LedgerSignSheet stage={activity.phase} accountName={activity.accountName} locked={activity.locked} onCancel={cancel} />
    </SheetPresentation>
  );

  // An iOS Modal is presented from the root view controller, which refuses while a native modal screen (swap, dApp
  // request) is up; the overlay window sits above those. Its full-screen scrim takes every touch outside the sheet.
  if (Platform.OS === 'ios') {
    return (
      <FullWindowOverlay>
        <View style={StyleSheet.absoluteFill} accessibilityViewIsModal onAccessibilityEscape={cancel} testID='ledger-sign-overlay'>
          {sheet}
        </View>
      </FullWindowOverlay>
    );
  }

  return (
    <Modal visible transparent animationType='none' statusBarTranslucent onRequestClose={cancel} onShow={protectModalWindow}>
      {sheet}
    </Modal>
  );
};
