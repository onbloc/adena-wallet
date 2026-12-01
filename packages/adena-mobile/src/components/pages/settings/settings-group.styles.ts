import { StyleSheet } from 'react-native';

import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  group: {
    borderRadius: radius.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    backgroundColor: colors.background.surface,
    paddingHorizontal: spacing.space16,
    paddingVertical: spacing.space12,
  },
  title: { paddingBottom: spacing.space4 },
  // Every row has a hairline under it, the last one included, as in the design.
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    minHeight: 48,
    paddingVertical: spacing.space8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border.subtle,
  },
  pressed: { opacity: 0.6 },
  texts: { flex: 1, gap: 2 },
  value: { flexShrink: 1, maxWidth: '50%' },
}));
