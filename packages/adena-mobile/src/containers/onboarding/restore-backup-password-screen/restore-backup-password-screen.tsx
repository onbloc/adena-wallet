import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useEffect, useRef, useState } from 'react';

import { RestoreBackupPasswordPage, RestoreBackupVersionOption } from '../../../components/pages';
import { toErrorMessage } from '../../../core/error-message';
import { AppErrorCode, isAppError } from '../../../core/errors';
import { useContainer } from '../../../di/container-provider';
import { OnboardingStackParamList } from '../../../navigation/types';
import { describeBackupError, formatBackupTime } from '../../../presenters/cloud-backup.presenter';
import { RestorableBackupVersion } from '../../../services/cloud-backup.service';
import { useOnboardingStore } from '../../../stores/onboarding.store';

const versionOption = (version: RestorableBackupVersion, index: number): RestoreBackupVersionOption => ({
  id: version.fileName,
  label: `${version.revision === null ? 'Version' : `Revision ${version.revision}`} · ${formatBackupTime(version.modifiedAt)}`,
  description: [index === 0 && 'Latest', version.current && 'Used on this device'].filter(Boolean).join(' · ') || undefined,
});

const CLOUD_ERRORS: AppErrorCode[] = [
  AppErrorCode.CLOUD_BACKUP_UNAVAILABLE,
  AppErrorCode.CLOUD_BACKUP_NOT_SIGNED_IN,
  AppErrorCode.CLOUD_BACKUP_QUOTA,
  AppErrorCode.NETWORK_ERROR,
  AppErrorCode.USER_REJECTED,
];

export const RestoreBackupPasswordScreen = ({ navigation, route }: NativeStackScreenProps<OnboardingStackParamList, 'RestoreBackupPassword'>): ReactElement => {
  const { cloudBackupService } = useContainer();
  const setRestoreBackup = useOnboardingStore(state => state.setRestoreBackup);
  const provider = cloudBackupService.provider;
  const { backup } = route.params;
  const versions = backup.versions;

  const [password, setPassword] = useState('');
  const [selectedVersionId, setSelectedVersionId] = useState<string>();
  const [versionSheetVisible, setVersionSheetVisible] = useState(false);
  // Unlocked by the latest version rejecting the password; the hint itself goes once a version is picked.
  const [canChooseVersion, setCanChooseVersion] = useState(false);
  const [showOlderVersionHint, setShowOlderVersionHint] = useState(false);
  const [error, setError] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  // Bumped when the user leaves, so an open that settles afterwards cannot take over another onboarding flow.
  const operationRef = useRef(0);
  // The newest version stays the default until the user picks another one.
  const selectedVersion = versions.find(version => version.fileName === selectedVersionId)?.fileName ?? backup.fileName;

  useEffect(() => {
    const unsubscribe = navigation.addListener('blur', () => {
      operationRef.current += 1;
      submittingRef.current = false;
      setSubmitting(false);
    });

    return (): void => {
      unsubscribe();
      operationRef.current += 1;
    };
  }, [navigation]);

  const handleSubmit = async (): Promise<void> => {
    if (!password || submittingRef.current) {
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    const operation = ++operationRef.current;

    try {
      // Every version goes through the same restore attempt limiter.
      const content = await cloudBackupService.openBackup(selectedVersion, password);

      // Dropped unused when the user left meanwhile.
      if (operation !== operationRef.current) {
        return;
      }

      setRestoreBackup(content);
      setPassword('');
      navigation.navigate('RestoreWallets');
    }
    catch (openError) {
      if (operation !== operationRef.current) {
        return;
      }

      if (isAppError(openError, AppErrorCode.INVALID_PASSWORD)) {
        setError('Incorrect backup password.');
        // An older version may still use an earlier backup password.
        const latestRejected = selectedVersion === versions[0]?.fileName && versions.length > 1;

        setShowOlderVersionHint(latestRejected);
        setCanChooseVersion(current => current || latestRejected);
      }
      else if (CLOUD_ERRORS.some(code => isAppError(openError, code))) {
        setError(describeBackupError(openError, provider).description);
      }
      else {
        setError(toErrorMessage(openError));
      }
    }
    finally {
      if (operation === operationRef.current) {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  };

  const handleSelectVersion = (id: string): void => {
    setSelectedVersionId(id);
    setVersionSheetVisible(false);
    setShowOlderVersionHint(false);
    setError(undefined);
  };

  return (
    <RestoreBackupPasswordPage
      password={password}
      onChangePassword={(value) => {
        setPassword(value);
        setError(undefined);
      }}
      error={error}
      submitting={submitting}
      onSubmit={handleSubmit}
      onBack={navigation.goBack}
      versions={versions.map(versionOption)}
      selectedVersionId={selectedVersion}
      canChooseVersion={canChooseVersion}
      showOlderVersionHint={showOlderVersionHint}
      versionSheetVisible={versionSheetVisible}
      onOpenVersions={() => !submittingRef.current && setVersionSheetVisible(true)}
      onSelectVersion={handleSelectVersion}
      onCloseVersions={() => setVersionSheetVisible(false)}
    />
  );
};
