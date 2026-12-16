import React, { ReactElement } from 'react';
import { Pressable, PressableStateCallbackType, StyleProp, ViewStyle } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Text } from '../../atoms';
import { useStyles } from './chat-confirm-line.styles';

export interface ChatConfirmLineProps {
  // The exact message a tap sends, shown in full.
  line: string;
  disabled?: boolean;
  onPress: (line: string) => void;
}

// A line the assistant asked the user to send back (a swap's terms): one tap sends it as the user's own message.
export const ChatConfirmLine = ({ line, disabled = false, onPress }: ChatConfirmLineProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const stylePressable = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [
    styles.base,
    { backgroundColor: disabled ? colors.action.disabled : pressed ? colors.action.secondaryPressed : colors.action.secondary },
  ];

  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={`Send ${line}`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => onPress(line)}
      style={stylePressable}
      testID='chat-confirm-line'
    >
      <Text variant='meta' color='secondary'>Tap to send</Text>
      <Text variant='body' color={disabled ? 'disabled' : 'primary'}>{line}</Text>
    </Pressable>
  );
};
