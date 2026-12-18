import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  strength: { marginTop: -spacing.space4, fontSize: 14 },
  savedPassword: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    minHeight: 52,
    paddingHorizontal: spacing.space16,
    borderRadius: radius.input,
    backgroundColor: colors.background.subtle,
    marginBottom: spacing.space8,
  },
  savedPasswordMask: { flex: 1, letterSpacing: 2 },
}));
