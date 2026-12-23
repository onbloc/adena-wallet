import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { Button, Spinner, Text } from '../../atoms';
import { InlineAlert, OptionCard, PageHeading, Screen, TopBar } from '../../molecules';
import { useStyles } from './connect-ledger.styles';

export interface LedgerDeviceView {
  id: string;
  name: string;
}

export interface LedgerProblemView {
  title: string;
  description: string;
  // e.g. "Open Settings" for a blocked permission, or "Try again".
  actionLabel: string;
  onAction: () => void;
}

// Steps before the account list: Bluetooth check, device search, pairing, then the Cosmos app.
export type ConnectLedgerStep
  = | { kind: 'checking' }
    | { kind: 'problem'; problem: LedgerProblemView }
    | { kind: 'scanning'; devices: LedgerDeviceView[]; searching: boolean }
    | { kind: 'connecting'; deviceName: string }
    | { kind: 'openApp'; deviceName: string; locked: boolean };

export interface ConnectLedgerPageProps {
  step: ConnectLedgerStep;
  onSelectDevice: (device: LedgerDeviceView) => void;
  onSearchAgain: () => void;
  onCancel: () => void;
  onBack: () => void;
}

const SearchingRow = ({ label }: { label: string }): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.searching}>
      <Spinner />
      <Text variant='meta' color='secondary'>{label}</Text>
    </View>
  );
};

const headingOf = (step: ConnectLedgerStep): { title: string; description?: string } => {
  switch (step.kind) {
    case 'checking':
      return { title: 'Connect your Ledger', description: 'Checking Bluetooth…' };
    case 'problem':
      return { title: step.problem.title };
    case 'scanning':
      return { title: 'Connect your Ledger', description: 'Unlock your Ledger Nano X, Stax or Flex, turn on its Bluetooth and keep it close to your phone.' };
    case 'connecting':
      return { title: `Pairing with ${step.deviceName}`, description: 'If asked, check that the pairing code matches on your phone and your Ledger, then confirm on both.' };
    case 'openApp':
      return step.locked
        ? { title: 'Unlock your Ledger', description: 'Enter your PIN on the Ledger, then open the Cosmos app.' }
        : { title: 'Open the Cosmos app on your Ledger', description: 'Install it with Ledger Live if it is not on your Ledger yet.' };
  }
};

export const ConnectLedgerPage = ({ step, onSelectDevice, onSearchAgain, onCancel, onBack }: ConnectLedgerPageProps): ReactElement => {
  const styles = useStyles();
  const heading = headingOf(step);
  const busy = step.kind === 'connecting' || step.kind === 'openApp';
  const nothingFound = step.kind === 'scanning' && !step.searching && step.devices.length === 0;

  return (
    <Screen
      header={<TopBar onBack={onBack} />}
      footer={(
        <View style={styles.footer}>
          {step.kind === 'problem' && <Button label={step.problem.actionLabel} onPress={step.problem.onAction} testID='connect-ledger-action' />}
          {nothingFound && <Button label='Search again' onPress={onSearchAgain} testID='connect-ledger-search-again' />}
          {busy && <Button label='Cancel' tone='secondary' onPress={onCancel} testID='connect-ledger-cancel' />}
        </View>
      )}
    >
      <PageHeading title={heading.title} description={heading.description} icon='wallet' />
      <View style={styles.body}>
        {step.kind === 'checking' && <SearchingRow label='Checking Bluetooth…' />}
        {step.kind === 'problem' && <InlineAlert tone='error' title={step.problem.description} />}
        {step.kind === 'scanning' && (
          <View style={styles.devices}>
            {step.devices.map(device => (
              <OptionCard key={device.id} variant='row' icon='wallet' title={device.name} onPress={() => onSelectDevice(device)} testID={`connect-ledger-device-${device.id}`} />
            ))}
            {step.searching && <SearchingRow label='Looking for your Ledger…' />}
            {nothingFound && <InlineAlert tone='warning' title='No Ledger found' description='Turn on your Ledger, unlock it and keep it close to your phone.' />}
          </View>
        )}
        {busy && <SearchingRow label={step.kind === 'connecting' ? 'Connecting…' : 'Waiting for the Cosmos app…'} />}
      </View>
    </Screen>
  );
};
