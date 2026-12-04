import React, { ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';

import { spacing, useThemeColors } from '../../../theme';
import { Icon, Text } from '../../atoms';

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.space12 },
  title: { flex: 1 },
  icon: { paddingTop: spacing.space4 },
});

// Sheet title with the globe glyph at its right, shared with the Android overlay.
export const DappRequestTitle = ({ title }: { title: string }): ReactElement => {
  const colors = useThemeColors();

  return (
    <View style={styles.row}>
      <Text variant='title' accessibilityRole='header' style={styles.title}>{title}</Text>
      <View style={styles.icon}>
        <Icon name='globe' size={24} color={colors.icon.primary} />
      </View>
    </View>
  );
};
