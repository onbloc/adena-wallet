import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useRef, useState } from 'react';

import { JS_SHEET, SheetPresentation } from '../../../components/molecules';
import { AddWalletPage } from '../../../components/pages';
import { FEATURES } from '../../../config/features';
import { toErrorMessage } from '../../../core/error-message';
import { KeyringType } from '../../../crypto/keyring';
import { useContainer } from '../../../di/container-provider';
import { isKeyAccount, SecretImportMode } from '../../../domain/account';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { useWhenOnTop } from '../../../hooks/use-when-on-top';
import { MainStackParamList } from '../../../navigation/types';
import { useSessionStore } from '../../../stores/session.store';
import { useToastStore } from '../../../stores/toast.store';

// "Add wallet" sheet: a new account of the recovery phrase, a view-only address, or an import.
export const AddWalletScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'AddWallet'>): ReactElement => {
  const whenOnTop = useWhenOnTop(navigation, route.key, { relative: true });
  const { accountService } = useContainer();
  const { accounts, account: current } = useWalletSnapshot();
  const bumpRevision = useSessionStore(state => state.bumpRevision);
  const showToast = useToastStore(state => state.show);
  const [creating, setCreating] = useState(false);
  // State updates land after the next render, so a quick second tap would add a second account.
  const creatingRef = useRef(false);

  // New accounts derive from the keyring of the selected HD account (or the first HD keyring).
  const handleCreate = async (): Promise<void> => {
    const keyAccounts = accounts.filter(isKeyAccount);
    const source = isKeyAccount(current) && current.keyringType === KeyringType.HD_WALLET
      ? current
      : keyAccounts.find(item => item.keyringType === KeyringType.HD_WALLET);

    if (!source) {
      navigation.replace('ImportAccount', { mode: SecretImportMode.MNEMONIC });
      return;
    }

    if (creatingRef.current) {
      return;
    }

    creatingRef.current = true;
    setCreating(true);

    try {
      const created = await accountService.createAccount(source.keyringId, KeyringType.HD_WALLET);

      bumpRevision();
      showToast(`${created.name} added`, 'success');
      // Selected only when leaving: a dApp request opened meanwhile stays bound to the current account.
      whenOnTop(() => {
        accountService.selectAccount(created.id);
        bumpRevision();
        navigation.goBack();
      });
    }
    catch (error) {
      showToast(toErrorMessage(error), 'error');
    }
    finally {
      creatingRef.current = false;
      setCreating(false);
    }
  };

  const handleAddViewOnly = (): void => navigation.replace('AddWatchAccount');

  // No mode: the import page offers both a recovery phrase and a private key.
  const handleImport = (): void => navigation.replace('ImportAccount');

  const handleHardware = (): void => navigation.replace('ConnectLedger');

  const page = (
    <AddWalletPage
      onCreate={handleCreate}
      creating={creating}
      onAddViewOnly={handleAddViewOnly}
      onImport={handleImport}
      onHardware={FEATURES.ledger ? handleHardware : undefined}
      onClose={navigation.goBack}
    />
  );

  return JS_SHEET ? <SheetPresentation dismissible={!creating} onDismiss={navigation.goBack}>{page}</SheetPresentation> : page;
};
