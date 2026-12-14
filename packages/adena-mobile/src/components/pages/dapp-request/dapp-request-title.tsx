import React, { ReactElement } from 'react';
import { StyleSheet } from 'react-native';

import { fontFamily } from '../../../theme';
import { Text } from '../../atoms';

const styles = StyleSheet.create({
  title: { fontFamily: fontFamily.bold, fontSize: 28, lineHeight: 34, letterSpacing: -0.4 },
});

// Sheet title, shared with the Android overlay.
export const DappRequestTitle = ({ title }: { title: string }): ReactElement => (
  <Text variant='title' accessibilityRole='header' style={styles.title}>{title}</Text>
);
