import React, { ReactElement, ReactNode, RefObject, use, useRef, useState } from 'react';
import { LayoutChangeEvent, Modal, Pressable, useWindowDimensions, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { useThemeColors } from '../../../theme';
import { protectModalWindow } from '../../../utils/modal-window-protection';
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
  // Custom trigger (e.g. a long-pressed card); it stays lit above the dimmed screen with the menu just over it.
  renderTrigger?: (open: () => void) => ReactNode;
  // Viewport the trigger scrolls in; the lit copy is clipped to it like the original.
  clipRef?: RefObject<MeasurableInWindow | null>;
}

export interface MeasurableInWindow {
  measureInWindow?: (callback: (x: number, y: number, width: number, height: number) => void) => void;
}

interface Rect { x: number; y: number; width: number; height: number }

const intersect = (a: Rect, b: Rect): Rect | null => {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);

  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
};

const MENU_ITEM_HEIGHT = 48;
const EDGE_MARGIN = 8;
const CARD_MENU_GAP = 10;
const CARD_MENU_MIN_WIDTH = 240;
const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

// "More" button that opens a small menu anchored under it, or a long-pressed card with its menu.
export const PopoverMenu = ({ items, accessibilityLabel = 'More options', testID, renderTrigger, clipRef }: PopoverMenuProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const { width, height } = useWindowDimensions();
  const insets = use(SafeAreaInsetsContext) ?? NO_INSETS;
  const triggerRef = useRef<React.ComponentRef<typeof View>>(null);
  const [trigger, setTrigger] = useState<Rect | null>(null);
  // Part of the trigger inside clipRef's viewport; null when nothing of it is visible.
  const [visibleTrigger, setVisibleTrigger] = useState<Rect | null>(null);
  const [menuSize, setMenuSize] = useState({ width: 0, height: 0 });

  const open = (): void => {
    const node = triggerRef.current;

    if (!node?.measureInWindow) {
      setTrigger({ x: width, y: 0, width: 0, height: 0 });
      return;
    }

    node.measureInWindow((x, y, w, h) => {
      const measured = { x, y, width: w, height: h };
      const viewport = clipRef?.current;

      if (!viewport?.measureInWindow) {
        setVisibleTrigger(measured);
        setTrigger(measured);
        return;
      }

      viewport.measureInWindow((vx, vy, vw, vh) => {
        setVisibleTrigger(intersect(measured, { x: vx, y: vy, width: vw, height: vh }));
        setTrigger(measured);
      });
    });
  };
  const close = (): void => {
    setTrigger(null);
    setVisibleTrigger(null);
    setMenuSize({ width: 0, height: 0 });
  };
  const handleMenuLayout = (event: LayoutChangeEvent): void => {
    const { width: w, height: h } = event.nativeEvent.layout;

    setMenuSize({ width: w, height: h });
  };
  const menuHeight = menuSize.height || items.length * MENU_ITEM_HEIGHT;
  const menuWidth = menuSize.width || (renderTrigger ? CARD_MENU_MIN_WIDTH : 0);
  const menuPosition = ((): { top: number; left?: number; right?: number } | null => {
    if (!trigger) {
      return null;
    }

    if (!renderTrigger) {
      // Right-aligned under the button, but kept on screen when it sits near the left edge.
      const right = Math.max(0, width - (trigger.x + trigger.width));

      return { top: trigger.y + trigger.height + 4, right: Math.min(right, Math.max(EDGE_MARGIN, width - menuWidth - EDGE_MARGIN)) };
    }

    // Left-aligned above the card; below it when there is no room above.
    const above = trigger.y - CARD_MENU_GAP - menuHeight;
    const below = Math.min(trigger.y + trigger.height + CARD_MENU_GAP, height - insets.bottom - menuHeight - EDGE_MARGIN);
    const left = Math.max(EDGE_MARGIN, Math.min(trigger.x, width - menuWidth - EDGE_MARGIN));

    return { top: above >= insets.top + EDGE_MARGIN ? above : Math.max(insets.top + EDGE_MARGIN, below), left };
  })();

  return (
    <>
      <View ref={triggerRef} collapsable={false}>
        {renderTrigger
          ? renderTrigger(open)
          : <IconButton icon='more' accessibilityLabel={accessibilityLabel} onPress={open} testID={testID} />}
      </View>
      <Modal transparent visible={trigger !== null} animationType='fade' onRequestClose={close} onShow={protectModalWindow} statusBarTranslucent>
        <Pressable accessibilityLabel='Close menu' style={[styles.backdrop, renderTrigger && styles.dimmed]} onPress={close}>
          {trigger && visibleTrigger && renderTrigger && (
            <View
              pointerEvents='none'
              accessibilityElementsHidden
              importantForAccessibility='no-hide-descendants'
              testID='popover-lifted'
              style={[styles.liftedClip, { top: visibleTrigger.y, left: visibleTrigger.x, width: visibleTrigger.width, height: visibleTrigger.height }]}
            >
              <View
                style={[
                  styles.lifted,
                  { top: trigger.y - visibleTrigger.y, left: trigger.x - visibleTrigger.x, width: trigger.width, height: trigger.height },
                ]}
              >
                {renderTrigger(() => undefined)}
              </View>
            </View>
          )}
          {menuPosition && (
            <View
              accessibilityRole='menu'
              testID='popover-menu'
              onLayout={handleMenuLayout}
              style={[styles.menu, renderTrigger && styles.cardMenu, menuPosition]}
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
