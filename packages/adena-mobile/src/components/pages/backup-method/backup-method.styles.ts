import { StyleSheet } from 'react-native';

import { spacing } from '../../../theme';

export const styles = StyleSheet.create({
  options: { marginTop: spacing.space8, marginBottom: spacing.space8 },
  actions: { flexDirection: 'row', gap: spacing.space12, marginTop: spacing.space8 },
  action: { flex: 1 },
});
