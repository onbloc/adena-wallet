import React, { ReactElement, ReactNode } from 'react';
import { View } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Button, Icon, Text, TextColor } from '../../atoms';
import { AcknowledgeSheet, PageHeading, Screen, TextField, TopBar } from '../../molecules';
import { useStyles } from './backup-password.styles';

export type BackupPasswordStep = 'create' | 'confirm';

export interface SavePasswordSheetProps {
  visible: boolean;
  // Only its length is shown.
  password: string;
  onBack: () => void;
  onContinue: () => void;
  onDismissed?: () => void;
}

export interface BackupPasswordPageProps {
  // e.g. "iCloud" or "Google Drive".
  providerName: string;
  // The password is chosen first, then typed again on its own step.
  step?: BackupPasswordStep;
  password: string;
  confirmPassword: string;
  onChangePassword: (value: string) => void;
  onChangeConfirmPassword: (value: string) => void;
  strength?: { label: string; color: TextColor };
  passwordError?: string;
  confirmError?: string;
  onSubmit: () => void;
  onBack: () => void;
  // Asked after the confirmation, before the password is used.
  savePasswordSheet?: SavePasswordSheetProps;
  // While the backup itself runs (settings), the button shows progress and the fields lock.
  submitting?: boolean;
  submittingLabel?: string;
  // Extra sheets or dialogs of the caller.
  children?: ReactNode;
}

const DESCRIPTION = 'You\'ll need to enter this to recover your funds. If you ever forget it, we can\'t retrieve it for you.';
const MAX_MASK = 16;

// Reminds the user that a lost backup password cannot be reset, showing it masked.
export const SavePasswordSheet = ({ visible, password, onBack, onContinue, onDismissed }: SavePasswordSheetProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();

  return (
    <AcknowledgeSheet
      visible={visible}
      lead={(
        <View style={styles.savedPassword} accessible accessibilityLabel='Your recovery password, hidden'>
          <Text variant='body' style={styles.savedPasswordMask}>{'•'.repeat(Math.min(Math.max(password.length, 1), MAX_MASK))}</Text>
          <Icon name='check' size={20} color={colors.icon.primary} />
        </View>
      )}
      title='Save this password'
      description='If you ever forget it, we can’t reset it for you. Write it down in a safe place or store it securely in a password manager.'
      checkLabel='I understand that ADENA cannot reset my recovery password.'
      onBack={onBack}
      onContinue={onContinue}
      onDismissed={onDismissed}
      testID='save-password'
    />
  );
};

export const BackupPasswordPage = ({
  providerName,
  step = 'create',
  password,
  confirmPassword,
  onChangePassword,
  onChangeConfirmPassword,
  strength,
  passwordError,
  confirmError,
  onSubmit,
  onBack,
  savePasswordSheet,
  submitting = false,
  submittingLabel,
  children,
}: BackupPasswordPageProps): ReactElement => {
  const styles = useStyles();
  const creating = step === 'create';
  const value = creating ? password : confirmPassword;

  return (
    <Screen
      header={<TopBar onBack={onBack} />}
      footer={(
        <Button
          label='Continue'
          disabled={!value}
          loading={submitting}
          loadingLabel={submittingLabel}
          onPress={onSubmit}
          testID='backup-password-submit'
        />
      )}
    >
      <PageHeading
        title={creating ? 'Create your recovery password' : 'Confirm your backup password'}
        icon='cloud'
        description={DESCRIPTION}
      />
      {creating
        ? (
            <TextField
              key='create'
              label={`${providerName} recovery password`}
              hideLabel
              value={password}
              onChangeText={onChangePassword}
              secure
              autoFocus
              returnKeyType='next'
              onSubmitEditing={() => password && onSubmit()}
              disabled={submitting}
              error={passwordError}
              testID='backup-password-input'
            />
          )
        : (
            <TextField
              key='confirm'
              label='Confirm recovery password'
              hideLabel
              value={confirmPassword}
              onChangeText={onChangeConfirmPassword}
              secure
              autoFocus
              returnKeyType='done'
              onSubmitEditing={() => confirmPassword && !submitting && onSubmit()}
              disabled={submitting}
              error={confirmError}
              testID='backup-password-confirm'
            />
          )}
      {creating && strength && !passwordError && (
        <Text variant='meta' color={strength.color} align='center' style={styles.strength} testID='backup-password-strength'>{strength.label}</Text>
      )}
      {savePasswordSheet && <SavePasswordSheet {...savePasswordSheet} />}
      {children}
    </Screen>
  );
};
