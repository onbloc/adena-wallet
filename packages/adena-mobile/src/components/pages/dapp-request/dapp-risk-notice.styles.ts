import { makeStyles, radius, spacing } from '../../../theme';

const ICON_SIZE = 22;

export const NOTICE_ICON_SIZE = ICON_SIZE;

export const useStyles = makeStyles(colors => ({
  unverified: {
    flexDirection: 'row',
    gap: spacing.space12,
    padding: spacing.space16,
    borderRadius: radius.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    backgroundColor: colors.background.surface,
  },
  texts: { flex: 1, gap: 2 },
  malicious: {
    gap: spacing.space4,
    paddingHorizontal: spacing.space20,
    paddingTop: spacing.space16,
    paddingBottom: spacing.space4,
    borderRadius: radius.surface,
    backgroundColor: colors.background.subtle,
  },
  heading: { flexDirection: 'row', alignItems: 'center', gap: spacing.space8 },
  headingTitle: { flexShrink: 1 },
  // Lines the text up under the heading, past the icon.
  indented: { paddingLeft: ICON_SIZE + spacing.space8 },
  acknowledge: { alignItems: 'center' },
  description: { fontSize: 15, lineHeight: 20 },
}));
