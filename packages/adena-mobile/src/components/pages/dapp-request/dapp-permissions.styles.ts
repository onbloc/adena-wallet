import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  card: { borderRadius: radius.input, borderWidth: 1, borderColor: colors.border.subtle, padding: spacing.space16, gap: spacing.space8 },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.space12 },
  item: { flexDirection: 'row', alignItems: 'center', gap: spacing.space8 },
  title: { flex: 1 },
}));
