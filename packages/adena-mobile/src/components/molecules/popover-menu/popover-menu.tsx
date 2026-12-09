import React, { ReactElement, ReactNode, useRef, useState } from 'react';
import { LayoutChangeEvent, Modal, Pressable, useWindowDimensions, View } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Icon, IconButton, IconName, Text } from '../../atoms';
import { useStyles } from './popover-menu.styles';

export interface PopoverMenuItem {
  key: string;
  label: string;
  icon?: IconName;
  destructive?: boolean;
  onPress: () => void;
  testID?: string;
}

export interface PopoverMenuProps {
  items: PopoverMenuItem[];
  accessibilityLabel?: string;
  testID?: string;
  // Custom trigger (e.g. a long-pressed card); the menu then opens over the trigger's top edge.
  renderTrigger?: (open: () => void) => ReactNode;
}

interface Anchor { top: number; right: number }

const MENU_ITEM_HEIGHT = 48;
const EDGE_MARGIN = 8;

// "More" button that opens a small menu anchored under it.
export const PopoverMenu = ({ items, accessibilityLabel = 'More options', testID, renderTrigger }: PopoverMenuProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const { width, height } = useWindowDimensions();
  const triggerRef = useRef<React.ComponentRef<typeof View>>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [menuWidth, setMenuWidth] = useState(0);

  const open = (): void => {
    const trigger = triggerRef.current;

    if (!trigger?.measureInWindow) {
      setAnchor({ top: 0, right: 0 });
      return;
    }

    trigger.measureInWindow((x, y, w, h) => setAnchor({
      top: renderTrigger ? Math.max(0, Math.min(y + 8, height - items.length * MENU_ITEM_HEIGHT - 32)) : y + h + 4,
      right: Math.max(0, width - (x + w)),
    }));
  };
  const close = (): void => {
    setAnchor(null);
    setMenuWidth(0);
  };
  // Right-aligned to the trigger, but kept on screen when the trigger sits near the left edge.
  const menuRight = anchor ? Math.min(anchor.right, Math.max(EDGE_MARGIN, width - menuWidth - EDGE_MARGIN)) : 0;
  const handleMenuLayout = (event: LayoutChangeEvent): void => setMenuWidth(event.nativeEvent.layout.width);

  return (
    <>
      <View ref={triggerRef} collapsable={false}>
        {renderTrigger
          ? renderTrigger(open)
          : <IconButton icon='more' accessibilityLabel={accessibilityLabel} onPress={open} testID={testID} />}
      </View>
      <Modal transparent visible={anchor !== null} animationType='fade' onRequestClose={close}>
        <Pressable accessibilityLabel='Close menu' style={[styles.backdrop, renderTrigger && styles.dimmed]} onPress={close}>
          {anchor && (
            <View
              accessibilityRole='menu'
              testID='popover-menu'
              onLayout={handleMenuLayout}
              style={[styles.menu, { top: anchor.top, right: menuRight }]}
            >
              {items.map((item, index) => {
                const tint = item.destructive ? colors.status.error : colors.text.primary;
                const handlePress = (): void => {
                  close();
                  item.onPress();
                };

                return (
                  <React.Fragment key={item.key}>
                    {index > 0 && <View style={styles.divider} />}
                    <Pressable
                      accessibilityRole='menuitem'
                      onPress={handlePress}
                      testID={item.testID}
                      style={({ pressed }) => [styles.item, pressed && styles.pressed]}
                    >
                      {item.icon && <Icon name={item.icon} size={24} color={colors.icon.primary} />}
                      <Text variant='row' style={[styles.label, { color: tint }]}>{item.label}</Text>
                    </Pressable>
                  </React.Fragment>
                );
              })}
            </View>
          )}
        </Pressable>
      </Modal>
    </>
  );
};
