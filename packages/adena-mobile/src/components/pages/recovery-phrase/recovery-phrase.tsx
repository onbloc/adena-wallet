import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { APP_CONFIG } from '../../../config/app';
import { Button } from '../../atoms';
import { BottomSheet, MnemonicGrid, PageHeading, PasswordSheet, PasswordSheetProps, Screen, TopBar } from '../../molecules';
import { PhraseTip } from '../backup-phrase';
import { useStyles } from './recovery-phrase.styles';

export interface RecoveryPrivacySheet {
  visible: boolean;
  onClose: () => void;
  onView: () => void;
  // Runs once the sheet is fully gone, so the password step opens after it.
  onDismissed?: () => void;
}

export interface RecoveryPhrasePageProps {
  words?: string[];
  // Reveal: the privacy notice when there is one, otherwise the password sheet.
  onOpenPasswordSheet: () => void;
  // Biometrics first when enabled, with the password field as the fallback.
  passwordSheet: Omit<PasswordSheetProps, 'title' | 'description' | 'confirmLabel'>;
  onCopy: () => void;
  onBack: () => void;
  // Asked before the phrase is shown.
  privacySheet?: RecoveryPrivacySheet;
  // In the backup flow: on to the verification once the words were shown.
  onContinue?: () => void;
}

// Placeholder cells while hidden; the real word count is only known after the password check.
// New wallets have 24 words (APP_CONFIG.mnemonicStrength); the masked grid shows that many.
const MASKED_WORDS = Array.from({ length: (APP_CONFIG.mnemonicStrength / 32) * 3 }, () => '');

export const RecoveryPhrasePage = (props: RecoveryPhrasePageProps): ReactElement => {
  const styles = useStyles();
  const revealed = props.words !== undefined;

  return (
    <Screen
      header={<TopBar onBack={props.onBack} />}
      footer={props.onContinue && <Button label='Continue' disabled={!revealed} onPress={props.onContinue} testID='recovery-phrase-continue' />}
    >
      <PageHeading
        title='Write down your recovery phrase'
        icon='copy'
        description={props.words
          ? `You'll need to enter all ${props.words.length} of these secret words to recover your wallet.`
          : `You'll need to enter all of these secret words to recover your wallet.`}
      />
      <View style={styles.card}>
        <MnemonicGrid words={props.words ?? MASKED_WORDS} masked={!revealed} variant='plain' collapsible={!revealed} />
        {revealed
          ? <Button label='Copy' tone='secondary' onPress={props.onCopy} style={styles.cardButton} testID='recovery-phrase-copy' />
          : <Button label='Reveal' tone='secondary' onPress={props.onOpenPasswordSheet} style={styles.cardButton} testID='recovery-phrase-reveal' />}
      </View>
      <PhraseTip />
      {props.privacySheet && (
        <BottomSheet
          visible={props.privacySheet.visible && !revealed}
          icon='info'
          title='View this in a private place'
          description='Anyone who knows your recovery phrase can access your wallet and funds.'
          onClose={props.privacySheet.onClose}
          onDismissed={props.privacySheet.onDismissed}
        >
          <View style={styles.sheetActions}>
            <Button label='Close' tone='secondary' fullWidth={false} style={styles.sheetAction} onPress={props.privacySheet.onClose} testID='recovery-privacy-close' />
            <Button label='View' fullWidth={false} style={styles.sheetAction} onPress={props.privacySheet.onView} testID='recovery-privacy-view' />
          </View>
        </BottomSheet>
      )}
      <PasswordSheet
        {...props.passwordSheet}
        visible={props.passwordSheet.visible && !revealed}
        title='Show recovery phrase'
        description='Enter your password to show the recovery phrase.'
        confirmLabel='Reveal phrase'
      />
    </Screen>
  );
};
