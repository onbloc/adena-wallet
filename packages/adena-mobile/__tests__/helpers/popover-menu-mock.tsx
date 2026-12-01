import React, { ReactElement, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import type { PopoverMenuProps } from '../../src/components/molecules/popover-menu';

// measureInWindow never answers under Jest, so the real menu cannot open; this one lists its items on press.
export const MockPopoverMenu = ({ items, accessibilityLabel = 'More options', testID }: PopoverMenuProps): ReactElement => {
  const [open, setOpen] = useState(false);

  const handleOpen = (): void => setOpen(true);

  return (
    <View>
      <Pressable accessibilityRole='button' accessibilityLabel={accessibilityLabel} onPress={handleOpen} testID={testID} />
      {open && items.map((item) => {
        const handlePress = (): void => {
          setOpen(false);
          item.onPress();
        };

        return (
          <Pressable key={item.key} accessibilityRole='menuitem' onPress={handlePress} testID={item.testID}>
            <Text>{item.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
};
