import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useQueryClient } from '@tanstack/react-query';
import React, { ReactElement, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { Dialog, isCoveredBySheet } from '../../../components/molecules';
import { BackupCompletePage, BackupPasswordPage, CloudBackupPage, CloudBackupPageState } from '../../../components/pages';
import { AppErrorCode, isAppError } from '../../../core/errors';
import { useContainer } from '../../../di/container-provider';
import { usePasswordGate } from '../../../hooks/use-password-gate';
import { MainStackParamList } from '../../../navigation/types';
import {
  backedUpItemLabels,
  BackupNoticeView,
  backupPasswordStrengthView,
  cloudProviderName,
  describeBackupError,
  describeRemoteChange,
  describeUploadError,
} from '../../../presenters/cloud-backup.presenter';
import { useCloudBackupStatusQuery } from '../../../queries/cloud-backup.queries';
import { queryKeys } from '../../../queries/query-keys';
import { BACKUP_PASSWORD_ISSUE_MESSAGE, evaluateBackupPassword, PasswordIssue } from '../../../security/password-policy';
import { CloudBackupStatus, isCloudBackupConfirmed } from '../../../services/cloud-backup.service';
import { useSessionStore } from '../../../stores/session.store';
import { useToastStore } from '../../../stores/toast.store';

// The backup password is chosen, then typed again on its own step.
interface BackupForm {
  step: 'create' | 'confirm';
  password: string;
  confirmPassword: string;
  passwordError?: string;
  confirmError?: string;
}

const EMPTY_FORM: BackupForm = { step: 'create', password: '', confirmPassword: '' };

const UPLOAD_CHECK_INTERVAL_MS = 10_000;

// Settings > cloud backup, and the cloud option of the backup flow from Home (`start`).
export const CloudBackupScreen = ({ navigation, route }: NativeStackScreenProps<MainStackParamList, 'CloudBackup'>): ReactElement => {
  const { cloudBackupService, backupReminder } = useContainer();
  const bumpRevision = useSessionStore(state => state.bumpRevision);
  const queryClient = useQueryClient();
  const showToast = useToastStore(state => state.show);
  const statusQuery = useCloudBackupStatusQuery();
  const provider = cloudBackupService.provider;
  const providerName = cloudProviderName(provider);
  const startRequested = route.params?.start === true;

  const [notice, setNotice] = useState<BackupNoticeView>();
  const [form, setForm] = useState<BackupForm | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [deleteDialogVisible, setDeleteDialogVisible] = useState(false);
  const [overwriteDescription, setOverwriteDescription] = useState<string | null>(null);
  const [saveSheetVisible, setSaveSheetVisible] = useState(false);
  const [startSheetVisible, setStartSheetVisible] = useState(false);
  const [completed, setCompleted] = useState(false);
  const savedRef = useRef(false);
  const startRef = useRef(false);
  // The first status decides once whether to ask for a backup (or, from the backup flow, to start one).
  const promptedRef = useRef(false);
  // Bumped whenever the password steps are dropped, so a check or backup settling afterwards changes nothing on screen.
  const formEpochRef = useRef(0);
  // Held only between the two steps of one backup; cleared on success, cancel, blur and background.
  const walletPasswordRef = useRef<string | null>(null);
  const submittingRef = useRef(false);
  const status = statusQuery.data;
  const uploading = status?.kind === 'backedUp' && status.uploading !== undefined;
  const wasUploadingRef = useRef(false);
  const { refetch: refetchStatus } = statusQuery;

  // The upload is checked again on focus, on return to the foreground and periodically while it runs.
  useEffect(() => {
    const unsubscribeFocus = navigation.addListener('focus', () => {
      void refetchStatus({ cancelRefetch: false });
    });
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refetchStatus({ cancelRefetch: false });
      }
    });

    return (): void => {
      unsubscribeFocus();
      appState.remove();
    };
  }, [navigation, refetchStatus]);

  useEffect(() => {
    if (!uploading) {
      return undefined;
    }

    const timer = setInterval(() => void refetchStatus({ cancelRefetch: false }), UPLOAD_CHECK_INTERVAL_MS);

    return (): void => clearInterval(timer);
  }, [uploading, refetchStatus]);

  useEffect(() => {
    if (wasUploadingRef.current && !uploading && status?.kind === 'backedUp') {
      showToast(`Backed up to ${providerName}`, 'success', { placement: 'top' });
    }

    wasUploadingRef.current = uploading;
  }, [uploading, status, providerName, showToast]);

  // A backup that is in the cloud and current covers the wallet Home asks about, so Home stops asking.
  useEffect(() => {
    const reminderKeyringId = backupReminder.getKeyringId();

    if (reminderKeyringId && isCloudBackupConfirmed(status)) {
      backupReminder.clear(reminderKeyringId);
      bumpRevision();
    }
  }, [backupReminder, bumpRevision, status]);

  useEffect(() => {
    const discard = (): void => {
      formEpochRef.current += 1;
      walletPasswordRef.current = null;
      savedRef.current = false;
      setForm(null);
      setOverwriteDescription(null);
      setSaveSheetVisible(false);
    };
    // Its password sheets are routes over this screen, not a departure from it.
    const unsubscribeBlur = navigation.addListener('blur', () => {
      if (!isCoveredBySheet(navigation)) {
        discard();
      }
    });
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        discard();
      }
    });

    return (): void => {
      unsubscribeBlur();
      appState.remove();
      walletPasswordRef.current = null;
    };
  }, [navigation]);

  const walletPasswordGate = usePasswordGate(async (password) => {
    const epoch = formEpochRef.current;

    await cloudBackupService.verifyWalletPassword(password);

    // Left or backgrounded meanwhile: the password is not kept.
    if (epoch !== formEpochRef.current) {
      return;
    }

    walletPasswordRef.current = password;
    setNotice(undefined);
    setOverwriteDescription(null);
    setForm(EMPTY_FORM);
  }, { prompt: { title: 'Back up wallet', cancel: 'Use password' } });

  const setStatus = (status: CloudBackupStatus): void => {
    queryClient.setQueryData(queryKeys.cloudBackupStatus(), status);
    void queryClient.invalidateQueries({ queryKey: queryKeys.restorableBackups(false) });
  };

  // Errors other than a wrong password close the sheet and show above the content.
  const deletePasswordGate = usePasswordGate(async (password) => {
    const target = deleteTarget;

    if (!target) {
      return;
    }

    try {
      await cloudBackupService.deleteBackup(target, { walletPassword: password });
    }
    catch (error) {
      if (isAppError(error, AppErrorCode.INVALID_PASSWORD) || isAppError(error, AppErrorCode.PASSWORD_ATTEMPTS_EXCEEDED)) {
        throw error;
      }

      setNotice(describeBackupError(error, provider));
      setDeleteTarget(null);
      return;
    }

    setDeleteTarget(null);
    setStatus(cloudBackupService.getLocalStatus());
    showToast(`Backup deleted from ${providerName}`, 'info', { placement: 'top' });
  }, { prompt: { title: 'Delete backup', cancel: 'Use password' } });

  const discardForm = (): void => {
    formEpochRef.current += 1;
    walletPasswordRef.current = null;
    savedRef.current = false;
    setForm(null);
    setOverwriteDescription(null);
    setSaveSheetVisible(false);
  };

  const updateForm = (patch: Partial<BackupForm>): void => setForm(current => (current ? { ...current, ...patch } : current));

  const submitBackup = async (overwrite: boolean): Promise<void> => {
    const walletPassword = walletPasswordRef.current;

    if (!form || submittingRef.current) {
      return;
    }

    if (!walletPassword) {
      discardForm();
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setNotice(undefined);
    const epoch = formEpochRef.current;

    try {
      const created = await cloudBackupService.createBackup({ walletPassword, backupPassword: form.password, confirmPassword: form.confirmPassword, overwrite });

      // An upload still running shows on the page; its confirmation waits for it.
      wasUploadingRef.current = created.kind === 'backedUp' && created.uploading !== undefined;
      setStatus(created);

      // Dropped meanwhile (e.g. backgrounded): the status updates, without the confirmation screen.
      if (epoch === formEpochRef.current) {
        discardForm();
        setCompleted(!wasUploadingRef.current);
      }
    }
    catch (error) {
      const failure = isAppError(error, AppErrorCode.INVALID_PASSWORD)
        ? { title: 'Incorrect wallet password', description: 'Start the backup again.' }
        : describeBackupError(error, provider);

      // Dropped meanwhile (e.g. Google's consent screen backgrounds the app): only the notice, so a form opened since is kept.
      if (epoch !== formEpochRef.current) {
        setNotice(failure);
      }
      else if (isAppError(error, AppErrorCode.WEAK_PASSWORD)) {
        updateForm({ step: 'create', confirmPassword: '', passwordError: error.message });
      }
      else if (isAppError(error, AppErrorCode.BACKUP_CONFLICT)) {
        // Keeps the form and both passwords until the user decides.
        setOverwriteDescription(error.message);
      }
      else {
        discardForm();
        setNotice(failure);
      }
    }
    finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  // Each step checks its own field; the backup itself waits for the save reminder.
  const handleFormSubmit = (): void => {
    const walletPassword = walletPasswordRef.current;

    if (!form || submittingRef.current) {
      return;
    }

    if (!walletPassword) {
      discardForm();
      return;
    }

    if (form.step === 'create') {
      const issue = cloudBackupService.findBackupPasswordIssue(form.password, form.password, walletPassword);

      if (issue) {
        updateForm({ passwordError: issue });
        return;
      }

      updateForm({ step: 'confirm', confirmPassword: '', confirmError: undefined });
      return;
    }

    const issue = cloudBackupService.findBackupPasswordIssue(form.password, form.confirmPassword, walletPassword);

    if (issue === BACKUP_PASSWORD_ISSUE_MESSAGE[PasswordIssue.NOT_MATCH]) {
      updateForm({ confirmError: issue });
      return;
    }

    if (issue) {
      updateForm({ step: 'create', confirmPassword: '', passwordError: issue });
      return;
    }

    savedRef.current = false;
    setSaveSheetVisible(true);
  };

  const handleSaveContinue = (): void => {
    savedRef.current = true;
    setSaveSheetVisible(false);
  };

  // Backs up once the reminder is gone, so its progress shows on the page.
  const handleSaveDismissed = (): void => {
    if (savedRef.current) {
      savedRef.current = false;
      void submitBackup(false);
    }
  };

  const handleConfirmOverwrite = (): void => {
    setOverwriteDescription(null);
    void submitBackup(true);
  };

  const requestDelete = (fileName: string): void => {
    setNotice(undefined);
    setDeleteTarget(fileName);
    setDeleteDialogVisible(true);
  };

  const handleConfirmDelete = (): void => {
    setDeleteDialogVisible(false);
    deletePasswordGate.open();
  };

  const handleCancelDelete = (): void => {
    setDeleteDialogVisible(false);
    setDeleteTarget(null);
  };

  // Google Drive asks for access here, never on its own.
  const handleRetry = async (): Promise<void> => {
    setNotice(undefined);

    if (isAppError(statusQuery.error, AppErrorCode.CLOUD_BACKUP_NOT_SIGNED_IN)) {
      try {
        setStatus(await cloudBackupService.getStatus({ interactive: true }));
        return;
      }
      catch {
        // Falls through to a plain refetch, which shows the current error.
      }
    }

    await statusQuery.refetch();
  };

  const handleBackUp = (): void => {
    setNotice(undefined);
    walletPasswordGate.open();
  };

  const { open: openWalletPasswordGate } = walletPasswordGate;

  // Without a backup the page asks right away; the backup flow from Home goes straight to the password.
  useEffect(() => {
    if (promptedRef.current || !status) {
      return;
    }

    promptedRef.current = true;

    if (startRequested) {
      openWalletPasswordGate();
    }
    else if (status.kind === 'none') {
      startRef.current = false;
      setStartSheetVisible(true);
    }
  }, [openWalletPasswordGate, startRequested, status]);

  const handleStartContinue = (): void => {
    startRef.current = true;
    setStartSheetVisible(false);
  };

  // The password step opens once the sheet is gone.
  const handleStartDismissed = (): void => {
    if (startRef.current) {
      startRef.current = false;
      handleBackUp();
    }
  };

  const handleFormBack = (): void => {
    if (submittingRef.current || !form) {
      return;
    }

    if (form.step === 'confirm') {
      updateForm({ step: 'create', confirmPassword: '', confirmError: undefined });
      return;
    }

    discardForm();
  };

  // From the backup flow the confirmation returns Home; from Settings it shows the backup status.
  const handleCompleteBack = (): void => {
    if (startRequested) {
      navigation.popTo('Main');
      return;
    }

    setCompleted(false);
  };

  const ownFileName = status?.kind === 'backedUp' ? status.fileName : undefined;

  const state: CloudBackupPageState = status
    ? status.kind === 'none'
      ? { kind: 'none' }
      : {
          kind: 'backedUp',
          outdated: status.outdated,
          items: backedUpItemLabels(status),
          ...(status.remoteChange && { remoteChange: describeRemoteChange(status.remoteChange, provider) }),
          ...(status.uploading && {
            upload: status.uploading.error === undefined ? {} : { error: describeUploadError(status.uploading.error, provider) },
          }),
        }
    : statusQuery.error && !statusQuery.isFetching
      ? { kind: 'error', ...describeBackupError(statusQuery.error, provider) }
      : { kind: 'loading' };

  if (completed) {
    return <BackupCompletePage providerName={providerName} onBack={handleCompleteBack} />;
  }

  if (form) {
    return (
      <BackupPasswordPage
        providerName={providerName}
        step={form.step}
        password={form.password}
        confirmPassword={form.confirmPassword}
        onChangePassword={value => updateForm({ password: value, passwordError: undefined })}
        onChangeConfirmPassword={value => updateForm({ confirmPassword: value, confirmError: undefined })}
        strength={form.password ? backupPasswordStrengthView(evaluateBackupPassword(form.password).strength) : undefined}
        passwordError={form.passwordError}
        confirmError={form.confirmError}
        onSubmit={handleFormSubmit}
        onBack={handleFormBack}
        submitting={submitting}
        submittingLabel='Backing up…'
        savePasswordSheet={{
          visible: saveSheetVisible,
          password: form.password,
          onBack: () => setSaveSheetVisible(false),
          onContinue: handleSaveContinue,
          onDismissed: handleSaveDismissed,
        }}
      >
        <Dialog
          visible={overwriteDescription !== null}
          title='Replace the backup?'
          description={overwriteDescription ?? ''}
          confirmLabel='Replace'
          destructive
          onConfirm={handleConfirmOverwrite}
          onCancel={() => setOverwriteDescription(null)}
        />
      </BackupPasswordPage>
    );
  }

  return (
    <CloudBackupPage
      providerName={providerName}
      state={state}
      notice={notice}
      onBackUp={handleBackUp}
      onRetry={handleRetry}
      onDelete={() => ownFileName && requestDelete(ownFileName)}
      deleteDialogVisible={deleteDialogVisible}
      deleting={deletePasswordGate.sheetProps.submitting}
      onConfirmDelete={handleConfirmDelete}
      onCancelDelete={handleCancelDelete}
      walletPasswordSheet={walletPasswordGate.sheetProps}
      deletePasswordSheet={deletePasswordGate.sheetProps}
      startSheet={{ visible: startSheetVisible, onCancel: () => setStartSheetVisible(false), onContinue: handleStartContinue, onDismissed: handleStartDismissed }}
      onBack={navigation.goBack}
    />
  );
};
