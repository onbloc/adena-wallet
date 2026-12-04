import React, { ReactElement } from 'react';
import { Pressable, PressableStateCallbackType, StyleProp, View, ViewStyle } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Icon, IconName, Text } from '../../atoms';
import { useStyles } from './recipient-row.styles';

export interface RecipientRowProps {
  label: string;
  description?: string;
  icon?: IconName;
  onPress: () => void;
  testID?: string;
}

// Flat recipient line with a hairline below, as in the recipient picker.
export const RecipientRow = ({ label, description, icon = 'wallet', onPress, testID }: RecipientRowProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const stylePressable = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.row, pressed && styles.pressed];

  return (
    <Pressable
      testID={testID}
      accessibilityRole='button'
      accessibilityLabel={[label, description].filter(Boolean).join(', ')}
      onPress={onPress}
      style={stylePressable}
    >
      <Icon name={icon} size={22} color={colors.icon.primary} />
      <View style={styles.texts}>
        <Text variant='row' numberOfLines={1}>{label}</Text>
        {description && <Text variant='meta' color='secondary' tabular numberOfLines={1}>{description}</Text>}
      </View>
    </Pressable>
  );
};
