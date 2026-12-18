import React, { ReactElement } from 'react';
import { Pressable, View } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Button, Icon, Spinner, Text } from '../../atoms';
import { BottomSheet, InlineAlert, PasswordSheet, PasswordSheetProps, Screen, TopBar } from '../../molecules';
import { useStyles } from './cloud-backup.styles';

export type CloudBackupPageState
  = | { kind: 'loading' }
    | { kind: 'error'; title: string; description: string }
    | { kind: 'none' }
    | {
      kind: 'backedUp';
      outdated: boolean;
      items: string[];
      remoteChange?: { title: string; description: string };
      // Saved on this device and still uploading; `error` is why the upload has not finished.
      upload?: { error?: { title: string; description: string } };
    };

// Asked when the page opens without a backup, before the backup password is chosen.
export interface CloudBackupStartSheet {
  visible: boolean;
  onCancel: () => void;
  onContinue: () => void;
  // Runs once the sheet is fully gone, so the password step opens after it.
  onDismissed?: () => void;
}

export interface CloudBackupPageProps {
  providerName: string;
  state: CloudBackupPageState;
  // Failure of the last backup or delete, shown above the content.
  notice?: { title: string; description: string };
  onBackUp: () => void;
  onRetry: () => void;
  onDelete: () => void;
  deleteDialogVisible: boolean;
  deleting: boolean;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
  // Defaults to the text for this wallet's own backup.
  deleteDialogDescription?: string;
  walletPasswordSheet: Omit<PasswordSheetProps, 'title' | 'description' | 'confirmLabel'>;
  // Shown after the delete confirmation; a backup is never deleted without the wallet password.
  deletePasswordSheet?: Omit<PasswordSheetProps, 'title' | 'description' | 'confirmLabel'>;
  startSheet?: CloudBackupStartSheet;
  onBack: () => void;
}

const BackedUpContent = ({ providerName, state }: { providerName: string; state: Extract<CloudBackupPageState, { kind: 'backedUp' }> }): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();

  const status = state.upload ? 'Uploading' : state.outdated ? 'Out of date' : 'Backed up';

  return (
    <>
      {state.upload?.error && <InlineAlert tone='error' title={state.upload.error.title} description={state.upload.error.description} />}
      {state.remoteChange && <InlineAlert tone='warning' title={state.remoteChange.title} description={state.remoteChange.description} />}
      {state.outdated && (
        <InlineAlert
          tone='warning'
          title='Accounts changed since your last backup'
          description='Back up again so a restore includes every account on this device.'
        />
      )}
      <View style={styles.items}>
        {state.items.map(item => (
          <View key={item} style={styles.item} accessible accessibilityLabel={`${item}, ${status}`}>
            <Text variant='body' style={styles.itemLabel}>{item}</Text>
            {state.upload || state.outdated
              ? <Text variant='meta' color='warning'>{status}</Text>
              : (
                  <>
                    <Text variant='meta' color='secondary'>Backed up</Text>
                    <Icon name='check' size={20} color={colors.icon.primary} />
                  </>
                )}
          </View>
        ))}
      </View>
      <Text variant='body' color='secondary'>
        {state.upload
          ? `Your backup is saved on this device and is not in ${providerName} yet. Keep Adena installed until the upload finishes.`
          : `By having your recovery phrase backed up to ${providerName}, you can recover your wallet just by being logged into your ${providerName} account on any device.`}
      </Text>
    </>
  );
};

const NoneContent = ({ providerName, onBackUp }: { providerName: string; onBackUp: () => void }): ReactElement => {
  const styles = useStyles();

  return (
    <>
      <Text variant='title' accessibilityRole='header'>{`Back up to ${providerName}`}</Text>
      <Text variant='body' color='secondary'>
        {`Setting a password will encrypt your recovery phrase backup, adding an extra level of protection if your ${providerName} account is ever compromised.`}
      </Text>
      {/* Opens the password step; the password itself is chosen there. */}
      <Pressable accessibilityRole='button' accessibilityLabel='Create a password' onPress={onBackUp} style={styles.fieldLike} testID='cloud-backup-create'>
        <Text variant='meta' color='secondary'>Create a password</Text>
      </Pressable>
    </>
  );
};

const Footer = ({ props }: { props: CloudBackupPageProps }): ReactElement | null => {
  const styles = useStyles();
  const { state } = props;

  switch (state.kind) {
    case 'loading':
      return null;
    case 'error':
      return <Button label='Try again' onPress={props.onRetry} testID='cloud-backup-retry' />;
    case 'none':
      return null;
    case 'backedUp':
      return (
        <View style={styles.footer}>
          {state.upload && <Button label='Check again' tone='secondary' onPress={props.onRetry} testID='cloud-backup-check-upload' />}
          {(state.outdated || state.remoteChange) && <Button label='Back up again' onPress={props.onBackUp} testID='cloud-backup-update' />}
          <Button label='Delete backup' tone='destructiveTint' onPress={props.onDelete} testID='cloud-backup-delete' />
        </View>
      );
  }
};

export const CloudBackupPage = (props: CloudBackupPageProps): ReactElement => {
  const styles = useStyles();
  const { state, providerName } = props;

  return (
    <Screen header={<TopBar title={`${providerName} backup`} onBack={props.onBack} />} footer={<Footer props={props} />}>
      {props.notice && <InlineAlert tone='error' title={props.notice.title} description={props.notice.description} />}
      {state.kind === 'loading' && <View style={styles.loading}><Spinner /></View>}
      {state.kind === 'error' && <InlineAlert tone='error' title={state.title} description={state.description} />}
      {state.kind === 'none' && <NoneContent providerName={providerName} onBackUp={props.onBackUp} />}
      {state.kind === 'backedUp' && <BackedUpContent providerName={providerName} state={state} />}
      <PasswordSheet
        {...props.walletPasswordSheet}
        title='Enter your wallet password'
        description='Your wallet password unlocks the keys to back up.'
        confirmLabel='Continue'
      />
      <BottomSheet
        visible={props.deleteDialogVisible}
        icon='info'
        title='Are you sure?'
        description={props.deleteDialogDescription
          ?? `If you delete your ${providerName} backup, you'll only be able to recover your wallet with a manual backup of your recovery phrase. Your assets can't be recovered if you lose your recovery phrase.`}
        dismissible={!props.deleting}
        onClose={props.onCancelDelete}
      >
        <View style={styles.sheetActions}>
          <Button label='Close' tone='secondary' fullWidth={false} style={styles.sheetAction} disabled={props.deleting} onPress={props.onCancelDelete} testID='cloud-backup-delete-cancel' />
          <Button
            label='Delete'
            tone='destructiveTint'
            fullWidth={false}
            style={styles.sheetAction}
            loading={props.deleting}
            loadingLabel='Delete'
            onPress={props.onConfirmDelete}
            testID='cloud-backup-delete-confirm'
          />
        </View>
      </BottomSheet>
      {props.deletePasswordSheet && (
        <PasswordSheet
          {...props.deletePasswordSheet}
          title='Enter your wallet password'
          description={`Your wallet password is required to delete a backup from ${providerName}.`}
          confirmLabel='Delete'
        />
      )}
      {props.startSheet && (
        <BottomSheet
          visible={props.startSheet.visible}
          icon='lock'
          title={`Back up recovery phrase to ${providerName}?`}
          description={`You haven’t backed up your recovery phrase to ${providerName} yet. By doing so, you can recover your wallet just by being logged in to ${providerName} on any device.`}
          onClose={props.startSheet.onCancel}
          onDismissed={props.startSheet.onDismissed}
        >
          <View style={styles.sheetActions}>
            <Button label='Cancel' tone='secondary' fullWidth={false} style={styles.sheetAction} onPress={props.startSheet.onCancel} testID='cloud-backup-start-cancel' />
            <Button label='Continue' fullWidth={false} style={styles.sheetAction} onPress={props.startSheet.onContinue} testID='cloud-backup-start-continue' />
          </View>
        </BottomSheet>
      )}
    </Screen>
  );
};
