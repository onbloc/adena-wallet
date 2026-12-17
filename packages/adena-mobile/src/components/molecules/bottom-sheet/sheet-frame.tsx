import React, { PropsWithChildren, ReactElement, ReactNode, use } from 'react';
import { Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useKeyboardHeight } from '../../../hooks/use-keyboard-height';
import { spacing, useThemeColors } from '../../../theme';
import { Icon, IconName, Text } from '../../atoms';
import { useStyles } from './bottom-sheet.styles';
import { JS_SHEET, SheetDragContext } from './sheet-presentation';

export type SheetTitleVariant = 'title' | 'section';

export interface SheetFrameProps {
  title: string;
  // 'section' (18/24) for confirm and review sheets; 'title' (26/34) otherwise.
  titleVariant?: SheetTitleVariant;
  description?: string;
  // Glyph tile above the title.
  icon?: IconName;
  // Shown above the title in place of the icon, e.g. the value the sheet asks about.
  lead?: ReactNode;
  // Kept for callers; sheets have no visible close button and close by drag, scrim, back or their own action.
  hideClose?: boolean;
  // Exposes the grabber to screen readers as a Dismiss sheet button; omitted while the sheet cannot be dismissed.
  onClose?: () => void;
}

const CLOSE_ACTIONS = [{ name: 'activate' as const }];

// Sheet chrome: grabber, title, description and a 24px inset. The sheet runs under the home indicator or
// navigation bar, so the bottom inset is kept clear, except above the iOS keyboard.
export const SheetFrame = ({ title, titleVariant = 'title', description, icon, lead, onClose, children }: PropsWithChildren<SheetFrameProps>): ReactElement => {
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
        { paddingBottom: bottomInset + spacing.space32 },
      ]}
    >
      <View {...dragHandlers} style={styles.dragArea} testID='sheet-drag-area'>
        {/* No visible close button, so screen readers get the grabber as a dismiss action. */}
        <View
          style={styles.handle}
          accessible={onClose !== undefined}
          accessibilityRole={onClose ? 'button' : undefined}
          accessibilityLabel={onClose ? 'Dismiss sheet' : undefined}
          // iOS VoiceOver activates through onAccessibilityTap; there the actions would only add a custom "activate" entry.
          accessibilityActions={onClose && Platform.OS === 'android' ? CLOSE_ACTIONS : undefined}
          onAccessibilityAction={onClose ? (): void => onClose() : undefined}
          onAccessibilityTap={onClose ? (): void => onClose() : undefined}
          testID='sheet-handle'
        />
        <View style={styles.heading}>
          {lead}
          {icon && !lead && (
            <View style={styles.iconTile}>
              <Icon name={icon} size={24} color={colors.icon.primary} />
            </View>
          )}
          {/* A blank title only keeps the row height (e.g. under an editor's own header), so it is not announced. */}
          <Text
            variant={titleVariant}
            accessibilityRole={blankTitle ? undefined : 'header'}
            accessibilityElementsHidden={blankTitle}
            importantForAccessibility={blankTitle ? 'no-hide-descendants' : undefined}
          >
            {title}
          </Text>
          {description && <Text variant='body' color='secondary'>{description}</Text>}
        </View>
      </View>
      <View collapsable={false} style={[styles.content, JS_SHEET && styles.shrinkable]}>{children}</View>
    </View>
  );
};
