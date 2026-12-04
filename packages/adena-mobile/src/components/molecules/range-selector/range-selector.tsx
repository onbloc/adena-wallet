import React, { ReactElement } from 'react';
import { Pressable, PressableStateCallbackType, StyleProp, View, ViewStyle } from 'react-native';

import { HapticKind } from '../../../domain/haptics';
import { useHaptics } from '../../../hooks/use-haptics';
import { Text } from '../../atoms';
import { useStyles } from './range-selector.styles';

export interface RangeSelectorProps<T extends string> {
  options: T[];
  selected: T;
  onSelect: (value: T) => void;
  // 'text' drops the pills; the selection is shown by weight and color only.
  variant?: 'pill' | 'text';
}

// Evenly spread pill selector (1H / 1D / 1W / 1M / 1Y) from the token details design.
export const RangeSelector = <T extends string>({ options, selected, onSelect, variant = 'pill' }: RangeSelectorProps<T>): ReactElement => {
  const styles = useStyles();
  const playHaptic = useHaptics();

  return (
    <View style={styles.row} accessibilityRole='tablist'>
      {options.map((option) => {
        const active = option === selected;

        const handlePress = (): void => {
          if (!active) {
            playHaptic(HapticKind.SELECTION);
          }

          onSelect(option);
        };

        const stylePressable = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => variant === 'text'
          ? [styles.textOption, pressed && styles.textPressed]
          : [styles.pill, active ? styles.active : pressed && styles.pressed];

        return (
          <Pressable
            key={option}
            accessibilityRole='tab'
            accessibilityState={{ selected: active }}
            onPress={handlePress}
            style={stylePressable}
          >
            {variant === 'text'
              ? <Text variant='meta' color={active ? 'primary' : 'secondary'} style={active && styles.textActive}>{option}</Text>
              : <Text variant='tab' color={active ? 'inverse' : 'primary'}>{option}</Text>}
          </Pressable>
        );
      })}
    </View>
  );
};
