import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Button, Icon, Text } from '../../atoms';
import { MnemonicGrid, PageHeading, Screen, TopBar } from '../../molecules';
import { useStyles } from './backup-phrase.styles';

export interface BackupPhrasePageProps {
  words: string[];
  // Words show only after the user asks; masked again while the app is in the background.
  masked: boolean;
  onReveal: () => void;
  // Shown in place of Reveal once the words are visible.
  onCopy?: () => void;
  // Continue stays off until the words were shown once.
  canContinue: boolean;
  onContinue: () => void;
  onBack: () => void;
}

export const BackupPhrasePage = ({ words, masked, onReveal, onCopy, canContinue, onContinue, onBack }: BackupPhrasePageProps): ReactElement => {
  const styles = useStyles();

  return (
    <Screen
      header={<TopBar onBack={onBack} />}
      footer={<Button label='Continue' disabled={!canContinue} onPress={onContinue} testID='backup-continue' />}
    >
      <PageHeading
        title='Write down your recovery phrase'
        icon='copy'
        description={`You'll need to enter all ${words.length} of these secret words to recover your wallet.`}
      />
      <View style={styles.card} testID={masked ? 'backup-phrase-masked' : 'backup-phrase-words'}>
        <MnemonicGrid words={words} masked={masked} variant='plain' collapsible={masked} />
        {masked
          ? <Button label='Reveal' tone='secondary' onPress={onReveal} style={styles.cardButton} testID='backup-reveal' />
          : onCopy && <Button label='Copy' tone='secondary' onPress={onCopy} style={styles.cardButton} testID='backup-copy' />}
      </View>
      <PhraseTip />
    </Screen>
  );
};

// Shared with the Settings recovery phrase page.
export const PhraseTip = (): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();

  return (
    <View style={styles.tip}>
      <Icon name='info' size={22} color={colors.icon.primary} />
      <Text variant='meta' color='secondary' style={styles.tipText}>We suggest writing this on a piece of paper and storing it in a secure place, like a safe.</Text>
    </View>
  );
};
