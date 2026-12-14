import React, { PropsWithChildren, ReactElement, ReactNode, use } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useKeyboardHeight } from '../../../hooks/use-keyboard-height';
import { spacing, useThemeColors } from '../../../theme';
import { Icon, IconButton, IconName, Text } from '../../atoms';
import { useStyles } from './bottom-sheet.styles';
import { JS_SHEET, SheetDragContext } from './sheet-presentation';

export interface SheetFrameProps {
  title: string;
  description?: string;
  // Glyph tile above the title; replaces the close button.
  icon?: IconName;
  // Shown above the title in place of the icon, e.g. the value the sheet asks about.
  lead?: ReactNode;
  hideClose?: boolean;
  // Shows the close button; omitted while the sheet cannot be dismissed.
  onClose?: () => void;
}

// Sheet chrome: grabber, title, close button, description and a 24px inset. The sheet runs under the home
// indicator or navigation bar, so the bottom inset is kept clear, except above the iOS keyboard.
export const SheetFrame = ({ title, description, icon, lead, hideClose, onClose, children }: PropsWithChildren<SheetFrameProps>): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const keyboardUp = useKeyboardHeight() > 0;
  const bottomInset = JS_SHEET && keyboardUp ? 0 : insets.bottom;
  const dragHandlers = use(SheetDragContext);
  const blankTitle = title.trim() === '';

  return (
    // Keeps the children inside this view. Fabric otherwise hoists them into the screen's content wrapper, where
    // react-native-screens finds the ScrollView and stretches it over the whole sheet (native formSheet).
    <View
      collapsable={false}
      style={[
        styles.sheet,
        JS_SHEET && styles.shrinkable,
        { paddingBottom: bottomInset + spacing.space20 },
      ]}
    >
      <View {...dragHandlers} style={styles.dragArea} testID='sheet-drag-area'>
        <View style={styles.handle} />
        {lead}
        {icon && !lead && (
          <View style={styles.iconTile}>
            <Icon name={icon} size={24} color={colors.icon.primary} />
          </View>
        )}
        <View style={styles.header}>
          {/* A blank title only keeps the row height (e.g. under an editor's own header), so it is not announced. */}
          <Text
            variant='largeTitle'
            style={[styles.title, (icon !== undefined || lead !== undefined) && styles.decisionTitle]}
            accessibilityRole={blankTitle ? undefined : 'header'}
            accessibilityElementsHidden={blankTitle}
            importantForAccessibility={blankTitle ? 'no-hide-descendants' : undefined}
          >
            {title}
          </Text>
          {onClose && !icon && !lead && !hideClose && <IconButton icon='close' variant='primary' accessibilityLabel='Close' onPress={onClose} />}
        </View>
      </View>
      {description && <Text variant='meta' color='secondary'>{description}</Text>}
      <View collapsable={false} style={[styles.content, JS_SHEET && styles.shrinkable]}>{children}</View>
    </View>
  );
};
