import { StyleSheet } from 'react-native';

import { radius, spacing } from '../../../theme';

export const styles = StyleSheet.create({
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.space4 },
  name: { flexShrink: 1 },
  identity: { flexDirection: 'row', alignItems: 'center', gap: spacing.space12 },
  thumbnail: { width: 48, height: 48, borderRadius: radius.circle, overflow: 'hidden' },
  names: { flex: 1, gap: spacing.space4 },
  stats: { flexDirection: 'row', gap: spacing.space12 },
  stat: { flex: 1, gap: spacing.space4 },
  row: { flexDirection: 'row', gap: spacing.space12 },
  cell: { flex: 1 },
});
