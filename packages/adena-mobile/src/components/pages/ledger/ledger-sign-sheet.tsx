import React, { ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';

import { spacing } from '../../../theme';
import { Button, Spinner, Text } from '../../atoms';
import { SheetFrame } from '../../molecules';

export type LedgerSignStage = 'connecting' | 'openApp' | 'confirm';

export interface LedgerSignSheetProps {
  stage: LedgerSignStage;
  accountName?: string;
  // The device answered that it is locked.
  locked?: boolean;
  onCancel: () => void;
}

const copyOf = ({ stage, accountName, locked }: LedgerSignSheetProps): { title: string; description: string } => {
  switch (stage) {
    case 'connecting':
      return { title: 'Connecting to your Ledger', description: 'Turn on your Ledger, unlock it and keep it close to your phone.' };
    case 'openApp':
      return locked
        ? { title: 'Unlock your Ledger', description: 'Enter your PIN on the Ledger, then open the Cosmos app.' }
        : { title: 'Open the Cosmos app', description: 'Open the Cosmos app on your Ledger to continue.' };
    case 'confirm':
      return { title: 'Confirm on your Ledger', description: `Review the request on your Ledger and approve it to sign${accountName ? ` with ${accountName}` : ''}.` };
  }
};

// Shown while a Ledger account signs; Cancel stops the request in Adena, and nothing is signed.
export const LedgerSignSheet = (props: LedgerSignSheetProps): ReactElement => {
  const { title, description } = copyOf(props);

  return (
    <SheetFrame title={title} icon='wallet'>
      <View style={styles.body}>
        <Text variant='body' color='secondary'>{description}</Text>
        <View style={styles.progress}>
          <Spinner size={28} />
        </View>
        <Button label='Cancel' tone='secondary' onPress={props.onCancel} testID='ledger-sign-cancel' />
      </View>
    </SheetFrame>
  );
};

const styles = StyleSheet.create({
  body: { gap: spacing.space16 },
  progress: { alignItems: 'center', paddingVertical: spacing.space8 },
});
