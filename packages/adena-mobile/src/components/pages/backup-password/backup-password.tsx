import React, { ReactElement } from 'react';

import { Button, Text, TextColor } from '../../atoms';
import { PageHeading, Screen, TextField, TopBar } from '../../molecules';
import { styles } from './backup-password.styles';

export type BackupPasswordStep = 'create' | 'confirm';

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
}

const DESCRIPTION = 'You\'ll need to enter this to recover your funds. If you ever forget it, we can\'t retrieve it for you.';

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
}: BackupPasswordPageProps): ReactElement => {
  const creating = step === 'create';
  const value = creating ? password : confirmPassword;

  return (
    <Screen
      header={<TopBar onBack={onBack} />}
      footer={<Button label='Continue' disabled={!value} onPress={onSubmit} testID='backup-password-submit' />}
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
              value={password}
              onChangeText={onChangePassword}
              placeholder='At least 12 characters'
              secure
              autoFocus
              returnKeyType='next'
              onSubmitEditing={() => password && onSubmit()}
              error={passwordError}
              testID='backup-password-input'
            />
          )
        : (
            <TextField
              key='confirm'
              label='Confirm recovery password'
              value={confirmPassword}
              onChangeText={onChangeConfirmPassword}
              placeholder='Enter the password again'
              secure
              autoFocus
              returnKeyType='done'
              onSubmitEditing={() => confirmPassword && onSubmit()}
              error={confirmError}
              testID='backup-password-confirm'
            />
          )}
      {creating && strength && !passwordError && (
        <Text variant='meta' color={strength.color} align='center' style={styles.strength} testID='backup-password-strength'>{strength.label}</Text>
      )}
    </Screen>
  );
};
