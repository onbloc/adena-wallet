import { makeStyles, radius, spacing, typography } from '../../../theme';

export const useStyles = makeStyles(() => ({
  box: { borderRadius: radius.surface, padding: spacing.space16, gap: spacing.space16, marginTop: spacing.space8 },
  input: { ...typography.body, minHeight: 72, padding: 0, textAlignVertical: 'top' },
  masked: { minHeight: 72, alignItems: 'flex-start', gap: spacing.space12 },
}));
