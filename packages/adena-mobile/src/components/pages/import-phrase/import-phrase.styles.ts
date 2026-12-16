import { makeStyles, radius, spacing, typography } from '../../../theme';

// Fixed-height card: the phrase fills the space above Paste, which sits at the bottom.
const BOX_HEIGHT = 176;

export const useStyles = makeStyles(() => ({
  box: { height: BOX_HEIGHT, borderRadius: radius.surface, padding: spacing.space16, gap: spacing.space16, marginTop: spacing.space8 },
  input: { ...typography.body, flex: 1, padding: 0, textAlignVertical: 'top' },
  masked: { flex: 1, alignItems: 'flex-start', gap: spacing.space12 },
}));
