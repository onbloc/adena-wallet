import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import React, { ReactElement, useCallback, useRef, useState } from 'react';

import { Button } from '../../../components/atoms';
import { BottomSheet, Dialog, PasswordSheet } from '../../../components/molecules';
import { AccountSettingsPage, RemovedSecret, RemoveWalletStep } from '../../../components/pages';
import { toErrorMessage } from '../../../core/error-message';
import { KeyringType } from '../../../crypto/keyring';
import { useContainer } from '../../../di/container-provider';
import { isKeyAccount, isWatchAccount } from '../../../domain/account';
import { useBiometricPassword } from '../../../hooks/use-biometric-password';
import { usePasswordGate } from '../../../hooks/use-password-gate';
import { useWalletSnapshot } from '../../../hooks/use-wallet-snapshot';
import { useWhenOnTop } from '../../../hooks/use-when-on-top';
import { MainStackParamList } from '../../../navigation/types';
import { toAvatarColor } from '../../../presenters/account.presenter';
import { cloudProviderName } from '../../../presenters/cloud-backup.presenter';
import { useCloudBackupAvailableQuery } from '../../../queries/cloud-backup.queries';
import { queryKeys } from '../../../queries/query-keys';
import { useSessionStore } from '../../../stores/session.store';
import { useToastStore } from '../../../stores/toast.store';
import { formatTokenAmount } from '../../../utils/amount';

const REMOVE_PROMPT = { title: 'Remove wallet', cancel: 'Use password' };

export const AccountSettingsScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'AccountSettings'>): ReactElement | null => {
  const whenOnTop = useWhenOnTop(navigation, route.key);
  const { accountId } = route.params;
  const { accountService, accountPhotoService, walletService, connectedAppService, aiSessionService, balanceService, cloudBackupService } = useContainer();
  const { accounts, network } = useWalletSnapshot();
  const bumpRevision = useSessionStore(state => state.bumpRevision);
  const showToast = useToastStore(state => state.show);
  const biometric = useBiometricPassword();
  const { data: cloudBackupAvailable } = useCloudBackupAvailableQuery();
  const account = accounts.find(item => item.id === accountId);
  const [confirmingWatchRemoval, setConfirmingWatchRemoval] = useState(false);
  const [removingWatch, setRemovingWatch] = useState(false);
  const [step, setStep] = useState<RemoveWalletStep | 'session-warning' | null>(null);
  const [removing, setRemoving] = useState(false);
  const removingRef = useRef(false);
  // What follows once the visible sheet is gone.
  const afterSheetRef = useRef<RemoveWalletStep | 'password' | null>(null);
  const removalStep = step === 'session-warning' ? null : step;

  const balance = useQuery({
    queryKey: queryKeys.nativeBalance(network.id, accountId),
    queryFn: () => (account ? balanceService.getNativeBalance(account, network) : Promise.reject(new Error('No account'))),
    enabled: Boolean(account) && removalStep !== null,
  });

  const removeAccount = useCallback(async (password: string) => {
    await walletService.removeAccount(accountId, password);
    bumpRevision();
    showToast('Wallet removed', 'success', { placement: 'top' });
    whenOnTop(() => navigation.popToTop());
  }, [accountId, bumpRevision, navigation, showToast, walletService, whenOnTop]);
  // The password fallback when biometrics are off, cancelled or failed.
  const passwordGate = usePasswordGate(removeAccount, { biometrics: false });

  if (!account) {
    return null;
  }

  const address = accountService.getAddress(account, network);
  const viewOnly = isWatchAccount(account);
  const keyAccounts = accounts.filter(isKeyAccount);
  const secret: RemovedSecret = !isKeyAccount(account)
    ? 'none'
    : account.keyringType !== KeyringType.HD_WALLET
      ? 'key'
      : keyAccounts.some(other => other.id !== account.id && other.keyringId === account.keyringId) ? 'none' : 'phrase';
  const connectedAppCount = new Set(connectedAppService.getConnectedApps().filter(app => app.accountId === account.id).map(app => app.origin)).size;

  const handleEditProfile = (): void => navigation.navigate('EditProfile', { accountId: account.id });

  const handleOpenConnectedApps = (): void => navigation.navigate('ConnectedApps', { accountId: account.id });

  const handleRequestWatchRemoval = (): void => setConfirmingWatchRemoval(true);

  const handleCancelWatchRemoval = (): void => setConfirmingWatchRemoval(false);

  // A view-only account holds no key, so it is removed after a plain confirmation.
  const handleRemoveWatch = async (): Promise<void> => {
    setRemovingWatch(true);

    try {
      await walletService.removeWatchAccount(account.id);
      setConfirmingWatchRemoval(false);
      bumpRevision();
      showToast('View-only wallet removed', 'success', { placement: 'top' });
      whenOnTop(() => navigation.popToTop());
    }
    catch (error) {
      showToast(toErrorMessage(error), 'error', { placement: 'top' });
    }
    finally {
      setRemovingWatch(false);
    }
  };

  const closeSheetThen = (next: RemoveWalletStep | 'password'): void => {
    afterSheetRef.current = next;
    setStep(null);
  };

  const handleSheetDismissed = (): void => {
    const next = afterSheetRef.current;

    afterSheetRef.current = null;

    if (next === 'password') {
      passwordGate.open();
    }
    else if (next) {
      setStep(next);
    }
  };

  // Biometrics release the password while the sheet shows progress; otherwise the password sheet takes over.
  const authorizeRemoval = async (): Promise<void> => {
    if (removingRef.current) {
      return;
    }

    removingRef.current = true;
    setRemoving(true);

    try {
      const result = biometric.option ? await biometric.read(REMOVE_PROMPT) : null;

      if (result?.ok) {
        try {
          await removeAccount(result.password);
          return;
        }
        catch (error) {
          showToast(toErrorMessage(error), 'error', { placement: 'top' });
        }
      }

      closeSheetThen('password');
    }
    finally {
      removingRef.current = false;
      setRemoving(false);
    }
  };

  const handleContinue = (): void => {
    if (secret === 'none') {
      void authorizeRemoval();
      return;
    }

    closeSheetThen('acknowledge');
  };

  const handleRequestRemoval = (): void => {
    if (!afterSheetRef.current) {
      setStep(aiSessionService.hasUnexpiredSession(accountId) ? 'session-warning' : 'confirm');
    }
  };

  const handleCancelRemoval = (): void => {
    afterSheetRef.current = null;
    setStep(null);
  };

  const nativeBalance = balance.data;

  return (
    <>
      <AccountSettingsPage
        name={account.name}
        address={address}
        avatarColor={toAvatarColor(account)}
        avatarPhoto={accountPhotoService.get(account.id)}
        onEditProfile={handleEditProfile}
        connectedAppCount={connectedAppCount}
        onOpenConnectedApps={viewOnly ? undefined : handleOpenConnectedApps}
        // The last signing account always stays; view-only ones can always go.
        canRemove={viewOnly || keyAccounts.length > 1}
        onRequestRemove={viewOnly ? handleRequestWatchRemoval : handleRequestRemoval}
        removal={viewOnly
          ? undefined
          : {
              wallet: {
                name: account.name,
                balance: nativeBalance ? `${formatTokenAmount(nativeBalance.amount, nativeBalance.decimals, 4)} ${nativeBalance.symbol}` : undefined,
                secret,
                cloudProviderName: cloudBackupAvailable ? cloudProviderName(cloudBackupService.provider) : undefined,
              },
              step: removalStep,
              removing,
              onContinue: handleContinue,
              onRemove: () => void authorizeRemoval(),
              onCancel: handleCancelRemoval,
              onDismissed: handleSheetDismissed,
            }}
        onBack={navigation.goBack}
      />
      {!viewOnly && (
        <>
          <BottomSheet
            visible={step === 'session-warning'}
            icon='info'
            title='Remove account without revoking?'
            description='Removal deletes the Onyx Chat session key from this device, but does not revoke the session on-chain. To revoke it first, cancel and use Revoke session in Chat on Onyx.'
            onClose={handleCancelRemoval}
            onDismissed={handleSheetDismissed}
          >
            <Button label='Continue' tone='destructive' onPress={() => closeSheetThen('confirm')} />
            <Button label='Cancel' tone='secondary' onPress={handleCancelRemoval} />
          </BottomSheet>
          <PasswordSheet
            {...passwordGate.sheetProps}
            title='Remove wallet'
            description={`Enter your password to remove ${account.name} from this device.`}
            confirmLabel='Remove wallet'
          />
        </>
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
