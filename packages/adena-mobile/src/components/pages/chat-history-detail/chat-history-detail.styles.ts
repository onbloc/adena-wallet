import { makeStyles, spacing } from '../../../theme';

export const useStyles = makeStyles(() => ({
  list: { flex: 1 },
  content: { flexGrow: 1, gap: spacing.space16, paddingBottom: spacing.space16 },
}));
