import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { Button } from '../../atoms';
import { SheetFrame, SheetMenuRow } from '../../molecules';
import { useStyles } from './add-wallet.styles';

export interface AddWalletPageProps {
  // Adds the next account of the wallet's recovery phrase.
  onCreate: () => void;
  creating?: boolean;
  onAddViewOnly: () => void;
  onImportPhrase: () => void;
  onImportPrivateKey: () => void;
  onClose: () => void;
}

export const AddWalletPage = ({ onCreate, creating = false, onAddViewOnly, onImportPhrase, onImportPrivateKey, onClose }: AddWalletPageProps): ReactElement => {
  const styles = useStyles();

  return (
    <SheetFrame title='Add wallet'>
      <View>
        <SheetMenuRow icon='wallet' label='Create a new wallet' loading={creating} onPress={onCreate} testID='add-wallet-create' />
        <SheetMenuRow icon='eye' label='Add a view-only wallet' disabled={creating} onPress={onAddViewOnly} testID='add-wallet-view-only' />
        <SheetMenuRow icon='receive' label='Import a new wallet' description='Recovery phrase' disabled={creating} onPress={onImportPhrase} testID='add-wallet-import' />
        <SheetMenuRow icon='key' label='Import a private key' disabled={creating} onPress={onImportPrivateKey} testID='add-wallet-import-key' />
      </View>
      <Button label='Close' onPress={onClose} style={styles.close} testID='add-wallet-close' />
    </SheetFrame>
  );
};
