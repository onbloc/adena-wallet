import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { OptionCard, PageHeading, Screen, TopBar } from '../../molecules';
import { styles } from './import-method.styles';

export interface ImportMethodPageProps {
  onRecoveryPhrase: () => void;
  // e.g. "iCloud"; the cloud option is hidden without it.
  cloudProviderName?: string;
  onCloudBackup?: () => void;
  // Starts the wallet from Ledger accounts; the row is hidden without it.
  onHardware?: () => void;
  onBack: () => void;
}

export const ImportMethodPage = ({ onRecoveryPhrase, cloudProviderName, onCloudBackup, onHardware, onBack }: ImportMethodPageProps): ReactElement => (
  <Screen header={<TopBar onBack={onBack} />}>
    <PageHeading title='Choose how you want to add your wallet' icon='wallet' />
    <View style={styles.options}>
      <OptionCard
        variant='row'
        icon='copy'
        title='Enter recovery phrase'
        description='Import from another crypto wallet.'
        onPress={onRecoveryPhrase}
        testID='import-method-phrase'
      />
      {cloudProviderName && onCloudBackup && (
        <OptionCard
          variant='row'
          icon='cloud'
          title='Restore a wallet'
          description={`Add wallets you've backed up to your ${cloudProviderName} account.`}
          onPress={onCloudBackup}
          testID='import-method-cloud'
        />
      )}
      {onHardware && <OptionCard variant='row' icon='wallet' title='Hardware' onPress={onHardware} testID='import-method-hardware' />}
    </View>
  </Screen>
);
