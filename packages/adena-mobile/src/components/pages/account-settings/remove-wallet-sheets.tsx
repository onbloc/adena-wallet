import React, { ReactElement, useState } from 'react';
import { View } from 'react-native';

import { Button, Checkbox, Text } from '../../atoms';
import { BottomSheet } from '../../molecules';
import { useStyles } from './account-settings.styles';

// What leaves the device with the wallet: its recovery phrase, its private key, or nothing (other wallets keep the phrase;
// 'device': a Ledger account, whose key stays on the Ledger).
export type RemovedSecret = 'phrase' | 'key' | 'none' | 'device';

export interface RemoveWalletView {
  name: string;
  // Shown on the wallet row, e.g. "1.5 GNOT".
  balance?: string;
  secret: RemovedSecret;
  // "iCloud" or "Google Drive" when cloud backup is offered.
  cloudProviderName?: string;
}

export type RemoveWalletStep = 'confirm' | 'acknowledge';

export interface RemoveWalletSheetsProps {
  wallet: RemoveWalletView;
  step: RemoveWalletStep | null;
  // The removal is being authorized or applied.
  removing: boolean;
  onContinue: () => void;
  onRemove: () => void;
  onCancel: () => void;
  // Runs once a sheet is fully gone, so the next one (or a password sheet) never stacks on it.
  onDismissed?: () => void;
}

const SECRET_NAMES: Record<Exclude<RemovedSecret, 'none' | 'device'>, string> = { phrase: 'recovery phrase', key: 'private key' };

const confirmDescription = ({ secret }: RemoveWalletView): string => (secret === 'device'
  ? 'This will remove your wallet from this device. Its key stays on your Ledger, so you can add it again any time.'
  : secret === 'none'
    ? 'This will remove your wallet from this device. Your recovery phrase stays for the other wallets made from it.'
    : `This will remove your wallet from this device along with your ${SECRET_NAMES[secret]}.`);

const acknowledgeDescription = ({ secret, cloudProviderName }: RemoveWalletView): string => {
  const name = SECRET_NAMES[secret === 'key' ? 'key' : 'phrase'];
  const saved = secret === 'phrase' && cloudProviderName ? `written down your ${name} or backed it up on ${cloudProviderName}` : `written down your ${name}`;

  return `Make sure you’ve ${saved}. You will not be able to access your funds otherwise.`;
};

// Removal asks twice: what is removed, then that its secret is backed up (skipped when nothing secret leaves the device).
export const RemoveWalletSheets = ({ wallet, step, removing, onContinue, onRemove, onCancel, onDismissed }: RemoveWalletSheetsProps): ReactElement => {
  const styles = useStyles();
  const [backedUp, setBackedUp] = useState(false);
  const [shownStep, setShownStep] = useState(step);
  const secretName = SECRET_NAMES[wallet.secret === 'key' ? 'key' : 'phrase'];

  // Each removal attempt starts unchecked: moving on to the password sheet hides this one without a cancel.
  if (step !== shownStep) {
    setShownStep(step);

    if (step === 'acknowledge') {
      setBackedUp(false);
    }
  }

  const handleCancel = (): void => {
    if (!removing) {
      onCancel();
    }
  };

  return (
    <>
      <BottomSheet
        visible={step === 'confirm'}
        icon='trash'
        title={`You’re removing ${wallet.name}`}
        description={confirmDescription(wallet)}
        dismissible={!removing}
        onClose={handleCancel}
        onDismissed={onDismissed}
      >
        <View style={styles.sheetActions}>
          <Button label='Cancel' tone='secondary' fullWidth={false} style={styles.sheetAction} disabled={removing} onPress={handleCancel} testID='remove-wallet-cancel' />
          <Button label='Continue' fullWidth={false} style={styles.sheetAction} loading={removing} onPress={onContinue} testID='remove-wallet-continue' />
        </View>
      </BottomSheet>
      <BottomSheet
        visible={step === 'acknowledge'}
        icon='info'
        title={`You’re removing your ${secretName}`}
        description={acknowledgeDescription(wallet)}
        dismissible={!removing}
        onClose={handleCancel}
        onDismissed={onDismissed}
      >
        <View style={styles.walletRow}>
          <Text variant='row' numberOfLines={1} style={styles.walletName}>{wallet.name}</Text>
          {wallet.balance ? <Text variant='meta' color='secondary'>{wallet.balance}</Text> : null}
        </View>
        <View style={styles.acknowledge}>
          <Checkbox label={`I backed up my ${secretName}`} value={backedUp ? 'on' : 'off'} onChange={setBackedUp} disabled={removing} />
          <Text variant='meta' color='secondary' style={styles.acknowledgeNote}>
            I understand that ADENA can’t help me recover my wallets if I failed to do so.
          </Text>
        </View>
        <Button
          label='Remove wallet'
          disabled={!backedUp}
          loading={removing}
          onPress={onRemove}
          testID='remove-wallet-confirm'
        />
      </BottomSheet>
    </>
  );
};
