import { makeStyles, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  // Flat group. Rows are 3pt apart and pad their own 44pt touch targets, so labels keep the 16pt rhythm
  // (8pt to the hairline, 16pt from it to the next label) and the title sits 16pt above the first label.
  group: { gap: 3 },
  // Navigation row: 44pt with the hairline inside (13pt + 22pt label + 8pt + 1pt); the last row's line is clear.
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    paddingTop: 13,
    paddingBottom: spacing.space8,
    borderBottomWidth: 1,
    borderBottomColor: 'transparent',
  },
  // A row on its own (account settings) is 46pt with its own bottom hairline.
  standaloneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    paddingVertical: spacing.space12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  // 44pt switch, 8pt below the previous hairline like the other rows (5pt + the group's 3pt).
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space8,
    minHeight: 50,
    paddingTop: 5,
    borderBottomWidth: 1,
    borderBottomColor: 'transparent',
  },
  // Hairline under every row but the last.
  divider: { borderBottomWidth: 1, borderBottomColor: colors.border.subtle },
  pressed: { opacity: 0.6 },
  texts: { flex: 1, gap: 2 },
  value: { flexShrink: 1, maxWidth: '50%' },
  switchTarget: { width: 52, alignItems: 'center' },
}));
