import { makeStyles, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  list: { gap: spacing.space16 },
  section: { gap: spacing.space4 },
  // Vertical line along the left edge of the Activity tab's history.
  timeline: { borderLeftWidth: 1, borderLeftColor: colors.border.subtle, paddingLeft: spacing.space16 },
}));
