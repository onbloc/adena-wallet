import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useCallback, useState } from 'react';

import { Dialog } from '../../../components/molecules';
import { AccountSettingsPage } from '../../../components/pages';
import { toErrorMessage } from '../../../core/error-message';
import { KeyringType } from '../../../crypto/keyring';
import { useContainer } from '../../../di/container-provider';
import { isKeyAccount, isWatchAccount } from '../../../domain/account';
import { useCopyToClipboard } from '../../../hooks/use-copy-to-clipboard';
import { usePasswordGate } from '../../../hooks/use-password-gate';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { MainStackParamList } from '../../../navigation/types';
import { toAvatarColor } from '../../../presenters/account.presenter';
import { useSessionStore } from '../../../stores/session.store';
import { useToastStore } from '../../../stores/toast.store';

export const AccountSettingsScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'AccountSettings'>): ReactElement | null => {
  const { accountId } = route.params;
  const { accountService, accountPhotoService, walletService, connectedAppService, aiSessionService } = useContainer();
  const { accounts, network } = useWalletSnapshot();
  const bumpRevision = useSessionStore(state => state.bumpRevision);
  const showToast = useToastStore(state => state.show);
  const copy = useCopyToClipboard();
  const account = accounts.find(item => item.id === accountId);
  const [confirmingSessionRemoval, setConfirmingSessionRemoval] = useState(false);
  const [confirmingWatchRemoval, setConfirmingWatchRemoval] = useState(false);
  const [removingWatch, setRemovingWatch] = useState(false);

  const removeAccount = useCallback(async (password: string) => {
    await walletService.removeAccount(accountId, password);
    bumpRevision();
    showToast('Account removed', 'success');
    navigation.popToTop();
  }, [accountId, bumpRevision, navigation, showToast, walletService]);
  const removeGate = usePasswordGate(removeAccount, { prompt: { title: 'Remove account', cancel: 'Use password' } });

  if (!account) {
    return null;
  }

  const address = accountService.getAddress(account, network);
  const viewOnly = isWatchAccount(account);

  const handleEditProfile = (): void => navigation.navigate('EditProfile', { accountId: account.id });

  const handleCopyAddress = (): void => copy(address);

  const handleOpenConnectedApps = (): void => navigation.navigate('ConnectedApps');

  const handleOpenRecoveryPhrase = (): void => {
    if (isKeyAccount(account)) {
      navigation.navigate('RecoveryPhrase', { keyringId: account.keyringId });
    }
  };

  const handleRequestKeyRemoval = (): void => {
    if (aiSessionService.hasUnexpiredSession(accountId)) {
      setConfirmingSessionRemoval(true);
    }
    else {
      removeGate.open();
    }
  };

  const handleConfirmSessionRemoval = (): void => {
    setConfirmingSessionRemoval(false);
    removeGate.open();
  };

  const handleRequestWatchRemoval = (): void => setConfirmingWatchRemoval(true);

  const handleCancelWatchRemoval = (): void => setConfirmingWatchRemoval(false);

  // A view-only account holds no key, so it is removed after a plain confirmation.
  const handleRemoveWatch = async (): Promise<void> => {
    setRemovingWatch(true);

    try {
      await walletService.removeWatchAccount(account.id);
      setConfirmingWatchRemoval(false);
      bumpRevision();
      showToast('View-only wallet removed', 'success');
      navigation.popToTop();
    }
    catch (error) {
      showToast(toErrorMessage(error), 'error');
    }
    finally {
      setRemovingWatch(false);
    }
  };

  const sourceLabel = isKeyAccount(account)
    ? account.keyringType === KeyringType.HD_WALLET ? `Recovery phrase · #${account.hdIndex + 1}` : 'Imported key'
    : 'View-only';

  return (
    <>
      <AccountSettingsPage
        name={account.name}
        address={address}
        sourceLabel={sourceLabel}
        avatarColor={toAvatarColor(account)}
        avatarPhoto={accountPhotoService.get(account.id)}
        onEditProfile={handleEditProfile}
        connectedAppCount={new Set(connectedAppService.getConnectedApps().map(app => app.origin)).size}
        hasRecoveryPhrase={isKeyAccount(account) && account.keyringType === KeyringType.HD_WALLET}
        // The last signing account always stays; view-only ones can always go.
        canRemove={viewOnly || accounts.filter(isKeyAccount).length > 1}
        onCopyAddress={handleCopyAddress}
        onOpenConnectedApps={viewOnly ? undefined : handleOpenConnectedApps}
        onOpenRecoveryPhrase={viewOnly ? undefined : handleOpenRecoveryPhrase}
        onRequestRemove={viewOnly ? handleRequestWatchRemoval : handleRequestKeyRemoval}
        removeSheet={viewOnly ? undefined : removeGate.sheetProps}
        onBack={navigation.goBack}
      />
      {confirmingSessionRemoval && (
        <Dialog
          visible
          title='Remove account without revoking?'
          description='Removal deletes the Onyx Chat session key from this device, but does not revoke the session on-chain. To revoke it first, cancel and use Revoke session in Chat on Onyx.'
          confirmLabel='Continue'
          destructive
          onConfirm={handleConfirmSessionRemoval}
          onCancel={() => setConfirmingSessionRemoval(false)}
        />
      )}
      {viewOnly && (
        <Dialog
          visible={confirmingWatchRemoval}
          title='Remove view-only wallet?'
          description='It stops being tracked on this device. You can add the address again anytime.'
          confirmLabel='Remove'
          destructive
          loading={removingWatch}
          onConfirm={handleRemoveWatch}
          onCancel={handleCancelWatchRemoval}
        />
      )}
    </>
  );
};
