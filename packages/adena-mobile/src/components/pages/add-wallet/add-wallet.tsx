import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { sizes } from '../../../theme';
import { Button } from '../../atoms';
import { SheetFrame, SheetMenuRow } from '../../molecules';
import { useStyles } from './add-wallet.styles';

export interface AddWalletPageProps {
  // Adds the next account of the wallet's recovery phrase.
  onCreate: () => void;
  creating?: boolean;
  onAddViewOnly: () => void;
  // Opens the import page, where the user picks a recovery phrase or a private key.
  onImport: () => void;
  onClose: () => void;
}

export const AddWalletPage = ({ onCreate, creating = false, onAddViewOnly, onImport, onClose }: AddWalletPageProps): ReactElement => {
  const styles = useStyles();

  return (
    <SheetFrame title='Add wallet'>
      <View style={styles.rows}>
        <SheetMenuRow icon='wallet' label='Create a new wallet' minHeight={sizes.sheetRow} loading={creating} onPress={onCreate} testID='add-wallet-create' />
        <SheetMenuRow icon='eye' label='Add a view-only wallet' minHeight={sizes.sheetRow} disabled={creating} onPress={onAddViewOnly} testID='add-wallet-view-only' />
        <SheetMenuRow icon='receive' label='Import a new wallet' minHeight={sizes.sheetRow} disabled={creating} onPress={onImport} testID='add-wallet-import' />
      </View>
      <Button label='Close' onPress={onClose} style={styles.close} testID='add-wallet-close' />
    </SheetFrame>
  );
};
