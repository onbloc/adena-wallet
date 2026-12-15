import React, { ReactElement, useRef, useState } from 'react';
import { View } from 'react-native';

import { Button } from '../../atoms';
import { BottomSheet, OptionCard, PageHeading, Screen, TopBar, TopBarTextButton } from '../../molecules';
import { styles } from './backup-method.styles';

export interface BackupMethodPageProps {
  title?: string;
  // e.g. "iCloud"; the cloud option is hidden without it.
  cloudProviderName?: string;
  onCloudBackup?: () => void;
  // Hidden without it, e.g. after importing a phrase the user already holds.
  onManualBackup?: () => void;
  // Shows Skip; without it only the back arrow leaves.
  onBackUpLater?: () => void;
  onBack: () => void;
  // Words in the phrase being backed up.
  wordCount?: number;
}

const NOTICES = [
  { key: 'access', icon: 'lock', title: 'This recovery phrase gives you full access to your wallet and funds' },
  { key: 'write', icon: 'copy', title: 'Write it down and keep it in a safe place' },
  { key: 'private', icon: 'eye', title: 'View this in private and do not share it with anyone' },
] as const;

export interface BackupNoticeSheetProps {
  visible: boolean;
  onClose: () => void;
  onContinue: () => void;
  // Runs once the sheet is fully gone, so the next screen is pushed after it.
  onDismissed?: () => void;
}

// Read before the phrase is shown.
export const BackupNoticeSheet = ({ visible, onClose, onContinue, onDismissed }: BackupNoticeSheetProps): ReactElement => (
  <BottomSheet
    visible={visible}
    icon='shield'
    title='Some important things to know'
    description='Read the following carefully before continuing.'
    onClose={onClose}
    onDismissed={onDismissed}
  >
    <View>
      {NOTICES.map(notice => <OptionCard key={notice.key} variant='row' icon={notice.icon} title={notice.title} />)}
    </View>
    <View style={styles.actions}>
      <Button label='Back' tone='secondary' fullWidth={false} style={styles.action} onPress={onClose} testID='backup-notice-back' />
      <Button label='Continue' fullWidth={false} style={styles.action} onPress={onContinue} testID='backup-notice-continue' />
    </View>
  </BottomSheet>
);

export const BackupMethodPage = ({ title = 'Choose your backup method', cloudProviderName, onCloudBackup, onManualBackup, onBackUpLater, onBack, wordCount = 12 }: BackupMethodPageProps): ReactElement => {
  const [helpVisible, setHelpVisible] = useState(false);
  const [noticeVisible, setNoticeVisible] = useState(false);
  const continueRef = useRef(false);

  const handleNoticeContinue = (): void => {
    continueRef.current = true;
    setNoticeVisible(false);
  };

  const handleNoticeDismissed = (): void => {
    if (continueRef.current) {
      continueRef.current = false;
      onManualBackup?.();
    }
  };

  return (
    <Screen
      header={(
        <TopBar
          onBack={onBack}
          trailing={onBackUpLater && <TopBarTextButton label='Skip' onPress={onBackUpLater} testID='backup-later' />}
        />
      )}
    >
      <PageHeading
        title={title}
        icon='shield'
        description='This is how you will recover your wallet if you delete the app or lose your device.'
      />
      <View style={styles.options}>
        {cloudProviderName && onCloudBackup && (
          <OptionCard
            variant='row'
            icon='cloud'
            title='Set a recovery password'
            description={`Back up your wallet via ${cloudProviderName}, protected by a recovery password.`}
            trailingLabel='Quick'
            onPress={onCloudBackup}
            testID='backup-method-cloud'
          />
        )}
        {onManualBackup && (
          <OptionCard
            variant='row'
            icon='edit'
            title='Write down recovery phrase'
            description={`Record your ${wordCount} secret words on a piece of paper and store it in a safe place.`}
            onPress={() => setNoticeVisible(true)}
            testID='backup-method-manual'
          />
        )}
      </View>
      <Button label='What’s a recovery phrase?' tone='tertiary' onPress={() => setHelpVisible(true)} testID='backup-learn-more' />
      <BackupNoticeSheet
        visible={noticeVisible}
        onClose={() => setNoticeVisible(false)}
        onContinue={handleNoticeContinue}
        onDismissed={handleNoticeDismissed}
      />
      <BottomSheet
        visible={helpVisible}
        title='What’s a recovery phrase?'
        description='A list of words that restores your wallet on any device. Anyone who has it can move your assets, and Adena cannot recover it for you.'
        onClose={() => setHelpVisible(false)}
      >
        <Button label='Got it' onPress={() => setHelpVisible(false)} />
      </BottomSheet>
    </Screen>
  );
};
