import { makeStyles, radius, spacing, typography } from '../../../theme';

// Card with Paste at the bottom: fixed height while editing, so the phrase scrolls inside it; at least as tall
// while masked, so larger text can push Show and Paste apart instead of overlapping.
const BOX_HEIGHT = 176;

export const useStyles = makeStyles(() => ({
  box: { borderRadius: radius.surface, padding: spacing.space16, gap: spacing.space16, marginTop: spacing.space8 },
  editorBox: { height: BOX_HEIGHT },
  maskedBox: { minHeight: BOX_HEIGHT },
  input: { ...typography.body, flex: 1, padding: 0, textAlignVertical: 'top' },
  masked: { flex: 1, alignItems: 'flex-start', gap: spacing.space12 },
}));
