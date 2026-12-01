import { makeStyles, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  identity: { flexDirection: 'row', alignItems: 'center', gap: spacing.space16 },
  texts: { flex: 1 },
  addressRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.space4 },
  remove: { backgroundColor: colors.action.secondary },
}));
