import React, { ReactElement, ReactNode, useState } from 'react';
import { View } from 'react-native';

import { Button, Checkbox, IconName } from '../../atoms';
import { BottomSheet } from '../bottom-sheet';
import { styles } from './acknowledge-sheet.styles';

export interface AcknowledgeSheetProps {
  visible: boolean;
  title: string;
  description: string;
  icon?: IconName;
  lead?: ReactNode;
  checkLabel: string;
  checkDescription?: string;
  onBack: () => void;
  // Enabled once the box is checked.
  onContinue: () => void;
  onDismissed?: () => void;
  testID?: string;
}

// Decision sheet that continues only after the user ticks an acknowledgement; unticked on every open.
export const AcknowledgeSheet = ({ visible, title, description, icon, lead, checkLabel, checkDescription, onBack, onContinue, onDismissed, testID = 'acknowledge' }: AcknowledgeSheetProps): ReactElement => {
  const [checked, setChecked] = useState(false);
  const [wasVisible, setWasVisible] = useState(visible);

  if (visible !== wasVisible) {
    setWasVisible(visible);

    if (visible) {
      setChecked(false);
    }
  }

  return (
    <BottomSheet visible={visible} icon={icon} lead={lead} title={title} description={description} onClose={onBack} onDismissed={onDismissed}>
      <Checkbox label={checkLabel} description={checkDescription} value={checked ? 'on' : 'off'} onChange={setChecked} />
      <View style={styles.actions}>
        <Button label='Back' tone='secondary' fullWidth={false} style={styles.action} onPress={onBack} testID={`${testID}-back`} />
        <Button label='Continue' fullWidth={false} style={styles.action} disabled={!checked} onPress={onContinue} testID={`${testID}-continue`} />
      </View>
    </BottomSheet>
  );
};
