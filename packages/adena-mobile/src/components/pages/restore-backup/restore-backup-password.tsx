import React, { ReactElement } from 'react';
import { Pressable, View } from 'react-native';

import { Button, Icon, Text } from '../../atoms';
import { BottomSheet, InlineAlert, Screen, TextField, TopBar } from '../../molecules';
import { useStyles } from './restore-backup.styles';

export interface RestoreBackupVersionOption {
  id: string;
  label: string;
  description?: string;
}

export interface RestoreBackupPasswordPageProps {
  password: string;
  onChangePassword: (value: string) => void;
  error?: string;
  submitting: boolean;
  onSubmit: () => void;
  onBack: () => void;
  // Stored versions of the backup, newest first. Offered only after the newest one rejected the password,
  // since an older version may still open with an earlier backup password.
  versions?: RestoreBackupVersionOption[];
  selectedVersionId?: string;
  // Stays on once unlocked, so the user can switch versions again (back to the latest too).
  canChooseVersion?: boolean;
  showOlderVersionHint?: boolean;
  versionSheetVisible?: boolean;
  onOpenVersions?: () => void;
  onSelectVersion?: (id: string) => void;
  onCloseVersions?: () => void;
}

const VersionSheet = (props: RestoreBackupPasswordPageProps): ReactElement => {
  const styles = useStyles();
  const versions = props.versions ?? [];

  return (
    <BottomSheet
      visible={Boolean(props.versionSheetVisible)}
      title='Choose a version'
      description='Each version opens with the backup password set when it was saved.'
      onClose={() => props.onCloseVersions?.()}
    >
      <View accessibilityRole='radiogroup' style={styles.versions}>
        {versions.map((version) => {
          const isSelected = version.id === (props.selectedVersionId ?? versions[0]?.id);

          return (
            <Pressable
              key={version.id}
              accessibilityRole='radio'
              accessibilityLabel={[version.label, version.description].filter(Boolean).join(', ')}
              accessibilityState={{ selected: isSelected }}
              onPress={() => props.onSelectVersion?.(version.id)}
              style={styles.version}
              testID={`restore-backup-version-${version.id}`}
            >
              <View style={styles.versionTexts}>
                <Text variant='row' numberOfLines={1}>{version.label}</Text>
                {version.description && <Text variant='meta' color='secondary'>{version.description}</Text>}
              </View>
              {isSelected && <Icon name='check' size={20} />}
            </Pressable>
          );
        })}
      </View>
    </BottomSheet>
  );
};

export const RestoreBackupPasswordPage = (props: RestoreBackupPasswordPageProps): ReactElement => {
  const styles = useStyles();
  const versions = props.versions ?? [];
  const selectedVersion = versions.find(version => version.id === props.selectedVersionId);

  // Return submits like the button: never empty, never twice.
  const handleSubmitEditing = (): void => {
    if (props.password && !props.submitting) {
      props.onSubmit();
    }
  };

  return (
    <Screen
      header={<TopBar onBack={props.onBack} />}
      footer={(
        <Button
          label='Continue'
          loadingLabel='Decrypting…'
          disabled={!props.password}
          loading={props.submitting}
          onPress={props.onSubmit}
          testID='restore-backup-submit'
        />
      )}
    >
      <Text variant='title' accessibilityRole='header'>Enter backup password</Text>
      {selectedVersion && selectedVersion.id !== versions[0]?.id && (
        <Text variant='meta' color='secondary' testID='restore-backup-version'>{`Opening ${selectedVersion.label}`}</Text>
      )}
      <TextField
        label='Backup password'
        value={props.password}
        onChangeText={props.onChangePassword}
        secure
        autoFocus
        returnKeyType='go'
        submitBehavior='submit'
        onSubmitEditing={handleSubmitEditing}
        disabled={props.submitting}
        error={props.error}
        testID='restore-backup-password'
      />
      {props.canChooseVersion && versions.length > 1 && (
        <View style={styles.hint}>
          {props.showOlderVersionHint && (
            <InlineAlert
              tone='info'
              title='Try an older version'
              description='This backup has older versions. If you set a different backup password before, an older version may open with it.'
            />
          )}
          <Button label='Choose another version' tone='secondary' onPress={props.onOpenVersions} disabled={props.submitting} testID='restore-backup-choose-version' />
        </View>
      )}
      {versions.length > 1 && <VersionSheet {...props} />}
    </Screen>
  );
};
