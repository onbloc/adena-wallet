import { makeStyles, spacing } from '../../../theme';

export const useStyles = makeStyles(() => ({
  current: { alignItems: 'center', gap: spacing.space8, paddingVertical: spacing.space8 },
  list: { gap: spacing.space8 },
  settings: { marginTop: spacing.space12 },
}));
