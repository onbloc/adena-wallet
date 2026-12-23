import { makeStyles, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  list: { gap: spacing.space16 },
  sections: { gap: spacing.space20 },
  section: { gap: spacing.space8 },
  footer: { gap: spacing.space8 },
  // Vertical line along the left edge of the Activity tab's history.
  timeline: { borderLeftWidth: 1, borderLeftColor: colors.border.subtle, paddingLeft: spacing.space16 },
}));
