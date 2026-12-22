import React, { ReactElement } from 'react';
import { Modal, View } from 'react-native';

import { Button, IconButton, Text } from '../../atoms';
import { useStyles } from './dialog.styles';

export interface DialogProps {
  visible: boolean;
  title: string;
  description?: string;
  confirmLabel: string;
  cancelLabel?: string;
  // A notice with a single action; the close button still calls onCancel.
  hideCancel?: boolean;
  destructive?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

// The scrim and card, for a caller that brings its own window.
export const DialogPanel = ({
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  hideCancel = false,
  destructive = false,
  loading = false,
  onConfirm,
  onCancel,
}: Omit<DialogProps, 'visible'>): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.scrim}>
      <View style={styles.dialog} accessibilityViewIsModal>
        <View style={styles.header}>
          <Text variant='section' style={styles.title} accessibilityRole='header'>{title}</Text>
          <IconButton icon='close' accessibilityLabel='Close' onPress={onCancel} />
        </View>
        {description && <Text variant='body' color='secondary'>{description}</Text>}
        <View style={styles.actions}>
          {!hideCancel && <Button label={cancelLabel} tone='secondary' size='compact' fullWidth={false} style={styles.action} onPress={onCancel} />}
          <Button
            label={confirmLabel}
            tone={destructive ? 'destructive' : 'primary'}
            size='compact'
            fullWidth={false}
            loading={loading}
            loadingLabel={confirmLabel}
            style={styles.action}
            onPress={onConfirm}
          />
        </View>
      </View>
    </View>
  );
};

// Blocking decision: short title, concrete consequence, explicit actions.
export const Dialog = ({ visible, ...panel }: DialogProps): ReactElement => (
  <Modal visible={visible} transparent animationType='fade' onRequestClose={panel.onCancel} statusBarTranslucent>
    <DialogPanel {...panel} />
  </Modal>
);
