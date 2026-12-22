import { useIsFocused } from '@react-navigation/native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useEffect, useState } from 'react';

import { RestoreBackupPage, RestoreBackupPageState } from '../../../components/pages';
import { isValidMnemonic, normalizeMnemonic } from '../../../crypto/mnemonic';
import { useContainer } from '../../../di/container-provider';
import { useHideWhenInactive } from '../../../hooks/use-hide-when-inactive';
import { useScreenshotWarning } from '../../../hooks/use-screenshot-warning';
import { OnboardingStackParamList } from '../../../navigation/types';
import { cloudProviderName, describeBackupError, formatBackupTime } from '../../../presenters/cloud-backup.presenter';
import { useRestorableBackupsQuery } from '../../../queries/cloud-backup.queries';
import { useOnboardingStore } from '../../../stores/onboarding.store';
import { formatAddress } from '../../../utils/address';

// Searches the cloud for backups: one goes straight to its password, several are listed,
// and with none the recovery phrase can be entered here.
export const RestoreBackupScreen = ({ navigation, route }: NativeStackScreenProps<OnboardingStackParamList, 'RestoreBackup'>): ReactElement => {
  const { cloudBackupService } = useContainer();
  const setMnemonic = useOnboardingStore(state => state.setMnemonic);
  const provider = cloudBackupService.provider;
  // The user asked to restore, so Google Drive may ask for access here.
  const backupsQuery = useRestorableBackupsQuery({ interactive: true });
  // Only a search run by this screen and finished counts; a cached list from an earlier visit may be stale.
  const settled = backupsQuery.isFetchedAfterMount && !backupsQuery.isFetching;
  const backups = settled && backupsQuery.isSuccess ? backupsQuery.data : undefined;
  const single = backups?.length === 1 ? backups[0] : null;
  const focused = useIsFocused();
  const [phrase, setPhrase] = useState('');
  const [phraseError, setPhraseError] = useState<string>();
  const { hidden, reveal } = useHideWhenInactive();

  useEffect(() => {
    if (single && focused) {
      navigation.replace('RestoreBackupPassword', { backup: single });
    }
  }, [navigation, single, focused]);

  const state: RestoreBackupPageState = !settled || single
    ? { kind: 'loading' }
    : backups
      ? backups.length === 0
        ? { kind: 'empty' }
        : {
            kind: 'ready',
            backups: backups.map(backup => ({
              id: backup.fileName,
              title: backup.address ? formatAddress(backup.address) : 'Wallet backup',
              subtitle: formatBackupTime(backup.modifiedAt),
            })),
          }
      : backupsQuery.isError
        ? { kind: 'error', ...describeBackupError(backupsQuery.error, provider) }
        : { kind: 'loading' };

  // The phrase field exists only when no backup was found.
  const { warning: screenshotWarning } = useScreenshotWarning(navigation, route.key, state.kind === 'empty' && !hidden && phrase.trim() !== '');

  const handleSelect = (id: string): void => {
    const backup = backups?.find(item => item.fileName === id);

    if (backup) {
      navigation.navigate('RestoreBackupPassword', { backup });
    }
  };

  const handleSubmitPhrase = (): void => {
    if (!isValidMnemonic(phrase)) {
      setPhraseError('Check the words and their order.');
      return;
    }

    setMnemonic(normalizeMnemonic(phrase));
    setPhrase('');
    navigation.navigate('SelectAccounts');
  };

  return (
    <>
      <RestoreBackupPage
        providerName={cloudProviderName(provider)}
        state={state}
        onSelect={handleSelect}
        onRetry={() => backupsQuery.refetch()}
        onBack={navigation.goBack}
        phraseEntry={{
          phrase,
          onChangePhrase: (value) => {
            setPhrase(value);
            setPhraseError(undefined);
          },
          error: phraseError,
          hidden,
          onReveal: reveal,
          onSubmit: handleSubmitPhrase,
        }}
      />
      {screenshotWarning}
    </>
  );
};
