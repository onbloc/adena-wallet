import { makeStyles, radius, sizes, spacing } from '../../../theme';

export const VIEW_ONLY_ICON_SIZE = 22;
export const HEADER_AVATAR_SIZE = 32;
// Clears the pinned eye on both sides so the label stays optically centered.
const VIEW_ONLY_TEXT_INSET = spacing.space20 + VIEW_ONLY_ICON_SIZE + spacing.space8;

export const useStyles = makeStyles(colors => ({
  root: { flex: 1, backgroundColor: colors.background.canvas },
  topBar: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: spacing.space8, paddingHorizontal: sizes.screenInset },
  identity: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.space8 },
  identityTexts: { flex: 1, alignItems: 'flex-start' },
  identityName: { maxWidth: '100%' },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  address: { flexDirection: 'row', alignItems: 'center', gap: spacing.space4, borderRadius: radius.smallControl },
  pressed: { opacity: 0.6 },
  content: { paddingHorizontal: sizes.screenInset, paddingTop: spacing.space12, gap: spacing.space16 },
  network: { flexDirection: 'row' },
  reminder: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    paddingVertical: spacing.space16,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  reminderTexts: { flex: 1, gap: spacing.space4 },
  // First-wallet carousel card: outlined, on the subtle fill.
  setupCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    minHeight: 100,
    paddingHorizontal: spacing.space16,
    paddingVertical: spacing.space12,
    borderRadius: radius.surface,
    borderWidth: 1,
    borderColor: colors.border.focus,
    backgroundColor: colors.background.subtle,
  },
  exploreSection: { gap: spacing.space8 },
  // The design sets guide descriptions a step above the 13pt meta text.
  reminderDescription: { fontSize: 15, lineHeight: 20 },
  assetList: { gap: spacing.space8 },
  // Collapsed "Hidden tokens (N)" line; opens the Assets screen.
  hiddenEntry: { alignSelf: 'center', justifyContent: 'center', minHeight: sizes.touchTarget, paddingHorizontal: spacing.space12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: spacing.space12 },
  gridCell: { width: '48%' },
  loading: { paddingVertical: spacing.space32 },
  viewOnlyFooter: {
    minHeight: sizes.controlCompact,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: VIEW_ONLY_TEXT_INSET,
    borderRadius: radius.circle,
    backgroundColor: colors.action.secondary,
  },
  viewOnlyIcon: { position: 'absolute', left: spacing.space20, top: 0, bottom: 0, justifyContent: 'center' },
}));
