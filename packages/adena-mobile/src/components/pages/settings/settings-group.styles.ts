import { StyleSheet } from 'react-native';

import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  group: {
    borderRadius: radius.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    backgroundColor: colors.background.surface,
    paddingHorizontal: spacing.space16,
    paddingTop: spacing.space12,
    // The last row's own vertical padding makes up the rest, so the bottom inset matches the top.
    paddingBottom: spacing.space4,
  },
  title: { paddingBottom: spacing.space4 },
  // Switch rows keep 48pt; navigation rows are 56pt, as drawn.
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    minHeight: 48,
    paddingVertical: spacing.space8,
  },
  linkRow: { minHeight: 56 },
  // Hairlines only between rows; the card's own edge closes the last one.
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border.subtle },
  pressed: { opacity: 0.6 },
  texts: { flex: 1, gap: 2 },
  value: { flexShrink: 1, maxWidth: '50%' },
}));
