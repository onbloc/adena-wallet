import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { Button } from '../../atoms';
import { MnemonicGrid, PageHeading, PasswordSheet, PasswordSheetProps, Screen, TopBar } from '../../molecules';
import { PhraseTip } from '../backup-phrase';
import { useStyles } from './recovery-phrase.styles';

export interface RecoveryPhrasePageProps {
  words?: string[];
  onOpenPasswordSheet: () => void;
  // Biometrics first when enabled, with the password field as the fallback.
  passwordSheet: Omit<PasswordSheetProps, 'title' | 'description' | 'confirmLabel'>;
  onCopy: () => void;
  onBack: () => void;
}

// Placeholder cells while hidden; the real word count is only known after the password check.
const MASKED_WORDS = Array.from({ length: 12 }, () => '');

export const RecoveryPhrasePage = (props: RecoveryPhrasePageProps): ReactElement => {
  const styles = useStyles();

  return (
    <Screen header={<TopBar onBack={props.onBack} />}>
      <PageHeading
        title='Write down your recovery phrase'
        icon='copy'
        description={props.words
          ? `You'll need to enter all ${props.words.length} of these secret words to recover your wallet.`
          : 'You\'ll need to enter all of these secret words to recover your wallet. Anyone with them can access your wallet.'}
      />
      <View style={styles.card}>
        <MnemonicGrid words={props.words ?? MASKED_WORDS} masked={!props.words} variant='plain' />
        {props.words
          ? <Button label='Copy' tone='secondary' onPress={props.onCopy} style={styles.cardButton} testID='recovery-phrase-copy' />
          : <Button label='Reveal' tone='secondary' onPress={props.onOpenPasswordSheet} style={styles.cardButton} testID='recovery-phrase-reveal' />}
      </View>
      <PhraseTip />
      <PasswordSheet
        {...props.passwordSheet}
        visible={props.passwordSheet.visible && !props.words}
        title='Show recovery phrase'
        description='Enter your password to show the recovery phrase.'
        confirmLabel='Reveal phrase'
      />
    </Screen>
  );
};
