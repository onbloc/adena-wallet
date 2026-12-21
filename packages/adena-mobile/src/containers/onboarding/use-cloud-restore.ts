import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useRef, useState } from 'react';

import { AppErrorCode, isAppError } from '../../core/errors';
import { useContainer } from '../../di/container-provider';
import { cloudProviderName } from '../../presenters/cloud-backup.presenter';
import { useCloudBackupAvailableQuery, useRestorableBackupsQuery } from '../../queries/cloud-backup.queries';
import { CloudBackupProvider } from '../../repositories/cloud-backup/cloud-backup-store';

export interface CloudProviderState {
  // Provider name (e.g. "iCloud") when a cloud backup may be restored or written; undefined otherwise.
  name: string | undefined;
  // The availability check or the backup search has not answered yet, so `name` is not final.
  pending: boolean;
}

export const useCloudProviderState = (options: { forRestore: boolean }): CloudProviderState => {
  const { cloudBackupService } = useContainer();
  const available = useCloudBackupAvailableQuery();
  const provider = cloudBackupService.provider;
  const searchBackups = options.forRestore && provider !== CloudBackupProvider.ICLOUD;
  const backups = useRestorableBackupsQuery({
    interactive: false,
    enabled: searchBackups && available.data === true,
  });

  // A cached answer that hides the cloud is not final while a refetch is running.
  if (available.isPending) {
    return { name: undefined, pending: true };
  }

  if (available.data !== true) {
    return { name: undefined, pending: available.isFetching };
  }

  if (searchBackups && backups.isPending) {
    return { name: undefined, pending: true };
  }

  // Google Drive cannot be searched before the user grants access, and a fresh iCloud install may not have
  // synced the file list yet, so restore shows whenever the cloud is usable (the restore page can check again).
  // Only an empty list or an unavailable cloud hides it; a failed search is not proof there is no backup.
  const canUse = !searchBackups
    || (backups.isSuccess ? backups.data.length > 0 : !isAppError(backups.error, AppErrorCode.CLOUD_BACKUP_UNAVAILABLE));

  return canUse
    ? { name: cloudProviderName(provider), pending: false }
    : { name: undefined, pending: backups.isFetching };
};

export const useCloudProvider = (options: { forRestore: boolean }): string | undefined => useCloudProviderState(options).name;

export interface CloudProviderDecision {
  name: string | undefined;
  // The check did not answer within the wait, so `name` is unknown rather than absent.
  timedOut: boolean;
}

export const CLOUD_CHECK_WAIT_MS = 3_000;

export interface CloudProviderGate extends CloudProviderState {
  // An action is waiting for the check; screens show their loading state meanwhile.
  waiting: boolean;
  run: (action: (decision: CloudProviderDecision) => void) => void;
  cancel: () => void;
}

// Runs a user action with the settled provider: right away when known, otherwise after the check answers
// or the bounded wait ends. Leaving the screen or cancel() drops the action, so a late answer never navigates.
export const useCloudProviderDecision = (options: { forRestore: boolean }): CloudProviderGate => {
  const state = useCloudProviderState(options);
  const actionRef = useRef<((decision: CloudProviderDecision) => void) | null>(null);
  const counterRef = useRef(0);
  // Each wait gets a new number; `ended` is the last one that timed out or was cancelled.
  const [attempt, setAttempt] = useState(0);
  const [ended, setEnded] = useState(0);
  const waiting = attempt !== ended && state.pending;

  useEffect(() => {
    const action = actionRef.current;

    if (!action || (state.pending && ended !== attempt)) {
      return;
    }

    actionRef.current = null;
    action(state.pending ? { name: undefined, timedOut: true } : { name: state.name, timedOut: false });
  }, [attempt, ended, state.pending, state.name]);

  useEffect(() => {
    if (!waiting) {
      return undefined;
    }

    const timer = setTimeout(() => setEnded(attempt), CLOUD_CHECK_WAIT_MS);

    return (): void => clearTimeout(timer);
  }, [waiting, attempt]);

  const cancel = useCallback((): void => {
    actionRef.current = null;
    setEnded(counterRef.current);
  }, []);

  useFocusEffect(useCallback((): (() => void) => (): void => {
    actionRef.current = null;
    setEnded(counterRef.current);
  }, []));

  const run = (action: (decision: CloudProviderDecision) => void): void => {
    if (actionRef.current) {
      return;
    }

    if (!state.pending) {
      action({ name: state.name, timedOut: false });
      return;
    }

    counterRef.current += 1;
    actionRef.current = action;
    setAttempt(counterRef.current);
  };

  return { ...state, waiting, run, cancel };
};
