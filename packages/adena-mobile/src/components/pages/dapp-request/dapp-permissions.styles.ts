import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  card: {
    borderRadius: radius.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    backgroundColor: colors.background.subtle,
    padding: spacing.space16,
    gap: spacing.space8,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.space12, paddingBottom: spacing.space4 },
  item: { flexDirection: 'row', alignItems: 'center', gap: spacing.space8 },
  title: { flex: 1 },
}));
