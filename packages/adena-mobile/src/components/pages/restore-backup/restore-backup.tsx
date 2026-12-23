import React, { ReactElement } from 'react';
import { Pressable, View } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Button, Icon, Text } from '../../atoms';
import { InlineAlert, ListSkeleton, Screen, TextField, TopBar } from '../../molecules';
import { useStyles } from './restore-backup.styles';

export interface RestoreBackupOption {
  id: string;
  // The backup's address label, or a generic title for backups written without one.
  title: string;
  // When it was backed up.
  subtitle: string;
}

export type RestoreBackupPageState
  = | { kind: 'loading' }
    | { kind: 'error'; title: string; description: string }
    | { kind: 'empty' }
    | { kind: 'ready'; backups: RestoreBackupOption[] };

// Without a backup, the user can type the recovery phrase right there instead.
export interface RestorePhraseEntry {
  phrase: string;
  onChangePhrase: (value: string) => void;
  error?: string;
  // Masked after the app left the foreground, so the app-switcher snapshot holds no secret.
  hidden?: boolean;
  onReveal?: () => void;
  onSubmit: () => void;
}

export interface RestoreBackupPageProps {
  providerName: string;
  state: RestoreBackupPageState;
  onSelect: (id: string) => void;
  onRetry: () => void;
  onBack: () => void;
  phraseEntry: RestorePhraseEntry;
}

const Heading = ({ title, description }: { title: string; description?: string }): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.heading}>
      <Text variant='title' accessibilityRole='header'>{title}</Text>
      {description && <Text variant='body' color='secondary'>{description}</Text>}
    </View>
  );
};

const BackupRow = ({ backup, onSelect }: { backup: RestoreBackupOption; onSelect: (id: string) => void }): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();

  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={`${backup.title}, ${backup.subtitle}`}
      onPress={() => onSelect(backup.id)}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      testID={`restore-backup-${backup.id}`}
    >
      <View style={styles.rowTexts}>
        <Text variant='row' numberOfLines={1}>{backup.title}</Text>
        <Text variant='meta' color='secondary' numberOfLines={1}>{backup.subtitle}</Text>
      </View>
      <Icon name='chevronRight' size={20} color={colors.icon.primary} />
    </Pressable>
  );
};

const PhraseField = ({ entry }: { entry: RestorePhraseEntry }): ReactElement => {
  const styles = useStyles();

  if (entry.hidden) {
    return (
      <View style={styles.masked} testID='restore-phrase-masked'>
        <Text variant='body' color='secondary'>Your recovery phrase is hidden.</Text>
        <Button label='Show' tone='secondary' leadingIcon='eye' fullWidth={false} onPress={entry.onReveal} testID='restore-phrase-reveal' />
      </View>
    );
  }

  return (
    <TextField
      label='Recovery phrase'
      value={entry.phrase}
      onChangeText={entry.onChangePhrase}
      placeholder='Type or paste recovery phrase'
      sensitive
      returnKeyType='done'
      submitBehavior='blurAndSubmit'
      onSubmitEditing={() => entry.phrase.trim() && entry.onSubmit()}
      error={entry.error}
      testID='restore-phrase-input'
    />
  );
};

// Searching for backups, then the list to pick from, or a recovery phrase field when none was found.
export const RestoreBackupPage = ({ providerName, state, onSelect, onRetry, onBack, phraseEntry }: RestoreBackupPageProps): ReactElement => {
  const styles = useStyles();

  const footer = state.kind === 'error'
    ? <Button label='Try again' onPress={onRetry} testID='restore-backup-retry' />
    : state.kind === 'empty'
      ? (
          <>
            <Button label='Try searching again' tone='secondary' onPress={onRetry} testID='restore-backup-check-again' />
            <Button label='Continue' disabled={!phraseEntry.phrase.trim()} onPress={phraseEntry.onSubmit} testID='restore-phrase-submit' />
          </>
        )
      : undefined;

  return (
    <Screen header={<TopBar onBack={onBack} />} footer={footer}>
      {state.kind === 'loading' && (
        <>
          <Heading title='Searching for backups…' />
          <ListSkeleton testID='restore-backup-searching' />
        </>
      )}
      {state.kind === 'error' && (
        <>
          <Heading title='Restore a wallet' />
          <InlineAlert tone='error' title={state.title} description={state.description} />
        </>
      )}
      {state.kind === 'empty' && (
        <>
          <Heading title='No backups found' description='Enter your recovery phrase below, or try searching for backups again.' />
          <PhraseField entry={phraseEntry} />
        </>
      )}
      {state.kind === 'ready' && (
        <>
          <Heading title='Restore a wallet' />
          <View style={styles.subheading}>
            <Text variant='section'>Select a backup to restore</Text>
            <Text variant='meta' color='secondary'>{`There are multiple recovery phrases backed up to your ${providerName}.`}</Text>
          </View>
          <View style={styles.list}>
            {state.backups.map(backup => <BackupRow key={backup.id} backup={backup} onSelect={onSelect} />)}
          </View>
        </>
      )}
    </Screen>
  );
};
