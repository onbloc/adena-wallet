import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { sizes } from '../../../theme';
import { Button } from '../../atoms';
import { OptionCard, SheetFrame, SheetMenuRow } from '../../molecules';
import { useStyles } from './add-wallet.styles';

export interface AddWalletPageProps {
  // Adds the next account of the wallet's recovery phrase.
  onCreate: () => void;
  creating?: boolean;
  onAddViewOnly: () => void;
  // Opens the import page, where the user picks a recovery phrase or a private key.
  onImport: () => void;
  // Connects a Ledger over Bluetooth; the row is hidden without it.
  onHardware?: () => void;
  onClose: () => void;
}

export const AddWalletPage = ({ onCreate, creating = false, onAddViewOnly, onImport, onHardware, onClose }: AddWalletPageProps): ReactElement => {
  const styles = useStyles();

  return (
    <SheetFrame title='Add wallet'>
      <View style={styles.rows}>
        <SheetMenuRow icon='wallet' label='Create a new wallet' minHeight={sizes.sheetRow} loading={creating} onPress={onCreate} testID='add-wallet-create' />
        <SheetMenuRow icon='eye' label='Add a view-only wallet' minHeight={sizes.sheetRow} disabled={creating} onPress={onAddViewOnly} testID='add-wallet-view-only' />
        <SheetMenuRow icon='receive' label='Import a new wallet' minHeight={sizes.sheetRow} disabled={creating} onPress={onImport} testID='add-wallet-import' />
        {onHardware && <OptionCard variant='row' icon='wallet' title='Hardware' disabled={creating} onPress={onHardware} testID='add-wallet-hardware' />}
      </View>
      <Button label='Close' onPress={onClose} style={styles.close} testID='add-wallet-close' />
    </SheetFrame>
  );
};
