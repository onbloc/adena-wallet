import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQueryClient } from '@tanstack/react-query';
import React, { ReactElement, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { BackupCompletePage, CreatePasswordPage, PasswordStrengthView } from '../../../components/pages';
import { toErrorMessage } from '../../../core/error-message';
import { AppErrorCode, isAppError } from '../../../core/errors';
import { useContainer } from '../../../di/container-provider';
import { OnboardingStackParamList } from '../../../navigation/types';
import { cloudProviderName } from '../../../presenters/cloud-backup.presenter';
import { queryKeys } from '../../../queries/query-keys';
import { useBiometricStatusQuery } from '../../../queries/wallet.queries';
import { evaluatePassword, findPasswordIssue, PASSWORD_ISSUE_MESSAGE, PasswordIssue, PasswordStrength } from '../../../security/password-policy';
import { ENABLE_BIOMETRICS_PROMPT } from '../../../services/wallet.service';
import { useOnboardingStore } from '../../../stores/onboarding.store';
import { SessionStatus, useSessionStore } from '../../../stores/session.store';
import { useToastStore } from '../../../stores/toast.store';
import { getBiometryLabel } from '../../../utils/biometry';
import { useFinishOnboarding } from '../use-finish-onboarding';

// The backup keeps running afterwards; only onboarding stops waiting for it.
const CLOUD_BACKUP_TIMEOUT_MS = 60_000;

const BIOMETRICS_FAILED_MESSAGE = 'Biometric unlock could not be enabled';

// How long the backup confirmation stays before the wallet opens on its own.
export const BACKUP_COMPLETE_MS = 2_500;

export const CreatePasswordScreen = ({ navigation }: NativeStackScreenProps<OnboardingStackParamList, 'CreatePassword'>): ReactElement => {
  const { walletService, cloudBackupService, backupReminder } = useContainer();
  const queryClient = useQueryClient();
  const mnemonic = useOnboardingStore(state => state.mnemonic);
  const ledger = useOnboardingStore(state => state.ledger);
  const restoreBackup = useOnboardingStore(state => state.restoreBackup);
  const restoreKeyringIds = useOnboardingStore(state => state.restoreKeyringIds);
  const hdIndexes = useOnboardingStore(state => state.hdIndexes);
  const backupPassword = useOnboardingStore(state => state.backupPassword);
  const protectTransactions = useOnboardingStore(state => state.protectTransactions);
  const phraseSaved = useOnboardingStore(state => state.phraseSaved);
  const biometric = useBiometricStatusQuery();
  // Fixed at mount: the flow this screen was opened for. The store is cleared on success while the button
  // still shows its progress label, and a later change there (e.g. a stale restore) must not swap the flow.
  const [source] = useState(() => (restoreBackup
    ? { restoreBackup, keyringIds: restoreKeyringIds, mnemonic: null, ledger: null }
    : { restoreBackup: null, keyringIds: null, mnemonic, ledger: mnemonic ? null : ledger }));
  const restoring = source.restoreBackup !== null;
  const clearOnboarding = useOnboardingStore(state => state.clear);
  const finishOnboarding = useFinishOnboarding();
  const setStatus = useSessionStore(state => state.setStatus);
  const showToast = useToastStore(state => state.show);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string>();
  const [confirmError, setConfirmError] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  // Set once the wallet exists and its cloud backup was confirmed; onboarding ends from that screen.
  const [backedUpTo, setBackedUpTo] = useState<string | null>(null);
  const finishingRef = useRef(false);
  const mountedRef = useRef(true);
  // The wallet is stored: a lock before this would undo its creation. Biometric setup and the backup can take a lock.
  const walletReadyRef = useRef(false);

  // Follows the full policy (length too), so a label never shows for a password submit would reject.
  const strength: PasswordStrengthView | undefined = password && !findPasswordIssue(password)
    ? evaluatePassword(password).strength === PasswordStrength.STRONG
      ? { label: 'Strong', color: 'success' }
      : { label: 'Medium', color: 'warning' }
    : undefined;

  const livePasswordIssue = password ? findPasswordIssue(password) : null;
  // Mismatch shows once the confirmation is as long as the password, so it does not flash while typing.
  const confirmMismatch = confirmPassword.length >= password.length && confirmPassword.length > 0 && confirmPassword !== password;

  const leave = async (): Promise<void> => {
    if (finishingRef.current) {
      return;
    }

    finishingRef.current = true;

    if (!(await finishOnboarding(navigation, () => mountedRef.current))) {
      finishingRef.current = false;
      walletReadyRef.current = false;
      submittingRef.current = false;
      setSubmitting(false);
      setBackedUpTo(null);
    }
  };
  const latestRef = useRef({ leave, backedUpTo });

  useEffect(() => {
    latestRef.current = { leave, backedUpTo };
  });

  // Android can destroy the activity here; the new wallet is then locked and onboarding ends without the screen.
  useLayoutEffect(() => {
    mountedRef.current = true;

    return (): void => {
      mountedRef.current = false;

      // Any other status means finishing itself replaced this screen.
      if (walletReadyRef.current && useSessionStore.getState().status === SessionStatus.EMPTY) {
        walletService.lock();
        void latestRef.current.leave();
      }
    };
  }, [walletService]);

  // Leaving mid-submit would let the stale phrase still create the wallet behind the user's back.
  // On the backup confirmation, back finishes onboarding instead.
  useEffect(() => navigation.addListener('beforeRemove', (event) => {
    if (submittingRef.current) {
      event.preventDefault();

      if (latestRef.current.backedUpTo) {
        void latestRef.current.leave();
      }
    }
  }), [navigation]);

  useEffect(() => {
    if (!backedUpTo) {
      return;
    }

    const timer = setTimeout(() => void latestRef.current.leave(), BACKUP_COMPLETE_MS);

    return (): void => clearTimeout(timer);
  }, [backedUpTo]);

  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !submitting });
  }, [navigation, submitting]);

  const handleBack = (): void => {
    if (!submittingRef.current) {
      navigation.goBack();
    }
  };

  // App access is on by default where the device supports it; Transactions only when chosen on the protect step.
  // A failure or cancel never blocks onboarding; it returns the warning to show once the backup outcome is known too.
  const enableSupportedBiometrics = async (): Promise<string | null> => {
    try {
      const kind = await walletService.getBiometryKind();

      if (!kind) {
        return null;
      }

      // No prompt over the lock screen of the next root.
      if (!mountedRef.current) {
        return BIOMETRICS_FAILED_MESSAGE;
      }

      let transactionsFailed = false;

      if (protectTransactions) {
        transactionsFailed = !(await walletService.enableAllBiometrics(password, ENABLE_BIOMETRICS_PROMPT)).transactionsEnabled;
      }
      else {
        await walletService.enableBiometricUnlock(password, ENABLE_BIOMETRICS_PROMPT);
      }

      await queryClient.invalidateQueries({ queryKey: queryKeys.biometric() });

      return transactionsFailed
        ? `${getBiometryLabel(kind) ?? 'Biometrics'} is on for unlocking, but not for transactions. You can turn it on in Settings.`
        : null;
    }
    catch (error) {
      // Android asks to confirm; declining after skipping the protect step is a choice, not a failure.
      return !protectTransactions && isAppError(error, AppErrorCode.BIOMETRICS_CANCELED) ? null : BIOMETRICS_FAILED_MESSAGE;
    }
  };

  // Chosen on the backup step. Only an upload the provider confirmed counts; a slow provider
  // (e.g. an interactive sign-in) must not hold the new wallet on this screen.
  const createCloudBackupIfChosen = async (): Promise<'none' | 'confirmed' | 'pending' | 'failed'> => {
    if (!backupPassword) {
      return 'none';
    }

    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
      const status = await Promise.race([
        cloudBackupService.createBackup({ walletPassword: password, backupPassword, confirmPassword: backupPassword }),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), CLOUD_BACKUP_TIMEOUT_MS);
        }),
      ]);

      if (status?.kind !== 'backedUp' || status.uploading?.error) {
        return 'failed';
      }

      return status.uploading ? 'pending' : 'confirmed';
    }
    catch {
      return 'failed';
    }
    finally {
      clearTimeout(timer);
    }
  };

  const submit = async (): Promise<void> => {
    if (submittingRef.current) {
      return;
    }

    const issue = findPasswordIssue(password, { confirm: confirmPassword });

    if (issue === PasswordIssue.NOT_MATCH) {
      setConfirmError(PASSWORD_ISSUE_MESSAGE[issue]);
      return;
    }

    if (issue) {
      setPasswordError(PASSWORD_ISSUE_MESSAGE[issue]);
      return;
    }

    if (backupPassword && password === backupPassword) {
      setPasswordError('Use a different password from your backup password');
      return;
    }

    // The phrase or backup the user chose is gone or was replaced: start over instead of using another one.
    if ((!source.mnemonic && !source.restoreBackup && !source.ledger) || mnemonic !== source.mnemonic || restoreBackup !== source.restoreBackup
      || (source.ledger !== null && ledger !== source.ledger)) {
      clearOnboarding();
      navigation.popToTop();
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    let keyringToBackUp: string | null = null;

    try {
      // A decrypted cloud backup is rebuilt with every keyring; otherwise one phrase becomes the wallet.
      if (source.restoreBackup) {
        await cloudBackupService.restoreWallet(source.restoreBackup, password, source.keyringIds ? { keyringIds: source.keyringIds } : {});
      }
      else if (source.mnemonic) {
        // The reminder is stored with the new wallet, so Home asks for a backup even after a restart.
        const account = await walletService.createWallet({ mnemonic: source.mnemonic, password, hdIndexes: hdIndexes ?? undefined, requireBackup: !phraseSaved });

        if (!phraseSaved) {
          keyringToBackUp = account.keyringId;
        }
      }
      // Ledger accounts only: no phrase to back up, the device holds the keys.
      else if (source.ledger) {
        await walletService.createLedgerWallet({ ...source.ledger, password });
      }

      walletReadyRef.current = true;

      // The screen went away during the creation: onboarding ends now, and only the backup goes on.
      if (!mountedRef.current) {
        walletService.lock();
        await leave();
      }

      const biometricWarning = await enableSupportedBiometrics();
      const backup = await createCloudBackupIfChosen();
      const provider = cloudProviderName(cloudBackupService.provider);

      if (backup === 'confirmed' && keyringToBackUp) {
        backupReminder.clear(keyringToBackUp);
      }

      const backupNotice = backup === 'failed'
        ? `${provider} backup did not finish. Back up your recovery phrase from Home.`
        : backup === 'pending' ? `${provider} is still uploading your backup.` : null;
      // There is one toast slot, so both outcomes share it rather than one replacing the other.
      const notices = [biometricWarning, backupNotice].filter((notice): notice is string => notice !== null);

      if (notices.length > 0) {
        showToast(
          notices.length === 1 ? notices[0] : notices.map(notice => (/[.!?]$/.test(notice) ? notice : `${notice}.`)).join(' '),
          biometricWarning || backup === 'failed' ? 'warning' : 'info',
        );
      }

      if (backup === 'confirmed' && mountedRef.current) {
        setBackedUpTo(provider);
        return;
      }

      await leave();
    }
    catch (error) {
      // A failure after the vault was written must not leave onboarding over an existing wallet.
      if (await walletService.getStatus().then(status => status !== SessionStatus.EMPTY, () => false)) {
        walletService.lock();
        clearOnboarding();
        showToast('Your wallet was saved. Unlock it to continue.', 'warning');
        setStatus(SessionStatus.LOCKED);
        return;
      }

      submittingRef.current = false;
      setPasswordError(toErrorMessage(error));
      setSubmitting(false);
    }
  };

  const handleChangePassword = (value: string): void => {
    // The vault is encrypted with the password captured on submit; later edits would not apply.
    if (submittingRef.current) {
      return;
    }

    setPassword(value);
    setPasswordError(undefined);
  };

  const handleChangeConfirmPassword = (value: string): void => {
    if (submittingRef.current) {
      return;
    }

    setConfirmPassword(value);
    setConfirmError(undefined);
  };

  if (backedUpTo) {
    return <BackupCompletePage providerName={backedUpTo} onBack={() => void leave()} />;
  }

  return (
    <CreatePasswordPage
      password={password}
      strength={strength}
      confirmPassword={confirmPassword}
      onChangePassword={handleChangePassword}
      onChangeConfirmPassword={handleChangeConfirmPassword}
      passwordError={passwordError}
      confirmError={confirmError}
      passwordHint={livePasswordIssue ? PASSWORD_ISSUE_MESSAGE[livePasswordIssue] : undefined}
      confirmHint={confirmMismatch ? PASSWORD_ISSUE_MESSAGE[PasswordIssue.NOT_MATCH] : undefined}
      submitting={submitting}
      onSubmit={submit}
      onBack={handleBack}
      // Same support rule as the protect step, which is shown only with a biometry label.
      eyebrow={getBiometryLabel(biometric.data?.kind ?? null) ? 'Setup / 2 of 2' : 'Setup / Password'}
      submitLabel={restoring ? 'Restore wallet' : undefined}
      submittingLabel={restoring ? 'Restoring wallet…' : undefined}
    />
  );
};
