import { makeStyles, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  // Flat group: title and rows stacked 8pt apart, no card.
  group: { gap: spacing.space8 },
  // Navigation rows are 38pt (22pt label + 8pt padding); switch rows keep the 44pt target.
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    paddingVertical: spacing.space8,
  },
  // A row on its own (account settings) is 46pt with its own bottom hairline.
  standaloneRow: { paddingVertical: spacing.space12, borderBottomWidth: 1, borderBottomColor: colors.border.subtle },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.space8, minHeight: 44 },
  // Hairline under every row but the last.
  divider: { borderBottomWidth: 1, borderBottomColor: colors.border.subtle },
  pressed: { opacity: 0.6 },
  texts: { flex: 1, gap: 2 },
  value: { flexShrink: 1, maxWidth: '50%' },
  switchTarget: { width: 52, alignItems: 'center' },
}));
