import { StyleSheet } from 'react-native';

import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    paddingVertical: spacing.space24,
    paddingHorizontal: spacing.space16,
    borderRadius: radius.surface,
    backgroundColor: colors.background.subtle,
  },
  pressed: { backgroundColor: colors.background.pressed },
  disabled: { opacity: 0.5 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space16,
    paddingVertical: spacing.space16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border.subtle,
  },
  rowPressed: { opacity: 0.6 },
  // Keeps the glyph on the title line rather than centered on a two-line description.
  rowIcon: { alignSelf: 'flex-start', paddingTop: 1 },
  iconBox: {
    width: 44,
    height: 44,
    borderRadius: radius.input,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background.canvas,
  },
  texts: { flex: 1, gap: spacing.space4 },
  description: { fontSize: 14, lineHeight: 18 },
  trailingLabel: { fontSize: 14 },
}));
