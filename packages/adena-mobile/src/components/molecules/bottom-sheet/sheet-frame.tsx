import React, { PropsWithChildren, ReactElement, use } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useKeyboardHeight } from '../../../hooks/use-keyboard-height';
import { spacing } from '../../../theme';
import { IconButton, Text } from '../../atoms';
import { useStyles } from './bottom-sheet.styles';
import { JS_SHEET, SheetDragContext } from './sheet-presentation';

export interface SheetFrameProps {
  title: string;
  description?: string;
  // Shows the close button; omitted while the sheet cannot be dismissed.
  onClose?: () => void;
}

// Sheet chrome: grabber, title, close button, description and a 24px inset. The sheet runs under the home
// indicator or navigation bar, so the bottom inset is kept clear, except above the iOS keyboard.
export const SheetFrame = ({ title, description, onClose, children }: PropsWithChildren<SheetFrameProps>): ReactElement => {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const keyboardUp = useKeyboardHeight() > 0;
  const bottomInset = JS_SHEET && keyboardUp ? 0 : insets.bottom;
  const dragHandlers = use(SheetDragContext);

  return (
    // Keeps the children inside this view. Fabric otherwise hoists them into the screen's content wrapper, where
    // react-native-screens finds the ScrollView and stretches it over the whole sheet (native formSheet).
    <View
      collapsable={false}
      style={[
        styles.sheet,
        { paddingBottom: bottomInset + spacing.space20 },
      ]}
    >
      <View {...dragHandlers} style={styles.dragArea} testID='sheet-drag-area'>
        <View style={styles.handle} />
        <View style={styles.header}>
          <Text variant='title' style={styles.title} accessibilityRole='header'>{title}</Text>
          {onClose && <IconButton icon='close' variant='primary' accessibilityLabel='Close' onPress={onClose} />}
        </View>
      </View>
      {description && <Text variant='body' color='secondary'>{description}</Text>}
      <View collapsable={false} style={styles.content}>{children}</View>
    </View>
  );
};
