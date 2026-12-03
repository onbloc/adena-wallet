import { StyleSheet } from 'react-native';

import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  card: {
    gap: spacing.space16,
    marginTop: spacing.space8,
    paddingTop: spacing.space20,
    paddingBottom: spacing.space16,
    paddingHorizontal: spacing.space16,
    borderRadius: radius.surface,
    backgroundColor: colors.background.subtle,
  },
  // A shade apart from the card it sits on.
  cardButton: { backgroundColor: colors.background.pressed },
  tip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    paddingVertical: spacing.space16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border.subtle,
  },
  tipText: { flex: 1, fontSize: 14, lineHeight: 20 },
}));
