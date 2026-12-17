import { fontFamily, makeStyles, radius, spacing } from '../../../theme';

const ICON_SIZE = 24;

export const NOTICE_ICON_SIZE = ICON_SIZE;

export const useStyles = makeStyles(colors => ({
  // Inline-alert box: 12pt radius, 12/16 padding, title and description 4pt apart.
  unverified: {
    flexDirection: 'row',
    gap: spacing.space12,
    paddingVertical: spacing.space12,
    paddingHorizontal: spacing.space16,
    borderRadius: radius.input,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    backgroundColor: colors.background.surface,
  },
  texts: { flex: 1, gap: spacing.space4 },
  malicious: {
    gap: 6,
    paddingHorizontal: spacing.space20,
    paddingTop: spacing.space16,
    paddingBottom: spacing.space4,
    borderRadius: radius.surface,
    backgroundColor: colors.background.subtle,
  },
  heading: { flexDirection: 'row', alignItems: 'center', gap: spacing.space8 },
  headingTitle: { flexShrink: 1, fontFamily: fontFamily.bold, fontSize: 15, lineHeight: 22 },
  // Lines the text up under the heading, past the icon.
  indented: { paddingLeft: ICON_SIZE + spacing.space8 },
  acknowledge: { alignItems: 'center' },
  description: { fontSize: 14, lineHeight: 20 },
}));
