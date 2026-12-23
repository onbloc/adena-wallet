import { makeStyles, spacing } from '../../../theme';

export const useStyles = makeStyles(() => ({
  body: { gap: spacing.space16, marginTop: spacing.space8 },
  devices: { marginTop: spacing.space8 },
  searching: { flexDirection: 'row', alignItems: 'center', gap: spacing.space12, paddingVertical: spacing.space16 },
  footer: { gap: spacing.space8 },
}));
