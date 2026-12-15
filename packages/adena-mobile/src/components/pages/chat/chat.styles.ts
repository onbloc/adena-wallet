import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  list: { flex: 1 },
  listContent: { flexGrow: 1, gap: spacing.space16, paddingBottom: spacing.space16 },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: spacing.space12, paddingVertical: spacing.space32 },
  suggestions: { alignItems: 'center', gap: spacing.space8, marginTop: spacing.space8 },
  banner: { gap: spacing.space8 },
  trailing: { flexDirection: 'row' },
  proposalMessage: { gap: spacing.space8 },
  settingsScroll: { flexGrow: 0, flexShrink: 1 },
  settingsContent: { gap: spacing.space12 },
  settingsCard: {
    gap: spacing.space12,
    padding: spacing.space12,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radius.surface,
    backgroundColor: colors.background.subtle,
  },
  settingsHeading: { gap: spacing.space4 },
}));
