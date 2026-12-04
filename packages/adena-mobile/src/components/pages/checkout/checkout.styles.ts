import { makeStyles, sizes, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  provider: {
    minHeight: sizes.expandedRow + spacing.space12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    paddingVertical: spacing.space16,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  providerPressed: { backgroundColor: colors.background.pressed },
  providerText: { flex: 1, gap: spacing.space4 },
}));
