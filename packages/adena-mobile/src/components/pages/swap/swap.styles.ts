import { fontFamily, makeStyles, radius, sizes, spacing, typography } from '../../../theme';

const FLIP_SIZE = 32;
// Touch height of the flip button; the extra height hangs over the gaps around the arrow.
const FLIP_TOUCH_SIZE = 48;
const FLIP_OVERHANG = (FLIP_TOUCH_SIZE - FLIP_SIZE) / 2;
const NETWORK_FEE_HEIGHT = 32;

export const useStyles = makeStyles(colors => ({
  escapeRoot: { flex: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.space4 },
  body: { flex: 1 },
  bodyContent: { gap: spacing.space8, paddingBottom: spacing.space8 },
  cardGroup: { gap: spacing.space8 },
  card: {
    borderRadius: radius.surface,
    paddingHorizontal: spacing.space16,
    paddingVertical: 14,
    gap: spacing.space4,
    backgroundColor: colors.background.subtle,
  },
  caption: { letterSpacing: 0.2 },
  cardMain: { flexDirection: 'row', alignItems: 'center', gap: spacing.space8 },
  cardFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.space8, minHeight: 24 },
  cardBalance: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.space8 },
  cardMeta: { flexShrink: 1 },
  amountField: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: 40 },
  caret: { width: 2, height: 30, borderRadius: 1, backgroundColor: colors.text.primary },
  amount: { flexShrink: 1, fontSize: 32, lineHeight: 40, letterSpacing: -0.6 },
  // The estimated side while its quote loads.
  amountLoading: { color: colors.text.disabled },
  tokenPill: {
    flexShrink: 0,
    maxWidth: '55%',
    minHeight: sizes.touchTarget - spacing.space8,
    borderRadius: radius.circle,
    paddingHorizontal: spacing.space8,
    marginRight: -spacing.space8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space4,
  },
  tokenPillPressed: { backgroundColor: colors.background.pressed },
  tokenPillLabel: { flexShrink: 1 },
  max: { minHeight: 24, paddingHorizontal: spacing.space4, borderRadius: radius.smallControl, alignItems: 'center', justifyContent: 'center' },
  maxPressed: { backgroundColor: colors.background.pressed },
  maxSpacer: { opacity: 0 },
  // Plain arrow between the cards, centered 24pt below the pay card. The row is
  // 48pt tall for a 48pt touch target and overlaps the receive card by 8pt
  // (drawn above it, transparent), so the arrow and the cards stay where they were.
  flipRow: {
    height: FLIP_TOUCH_SIZE,
    marginTop: spacing.space8 - FLIP_OVERHANG,
    marginBottom: -FLIP_OVERHANG,
    zIndex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flipTouch: { width: FLIP_SIZE, height: FLIP_TOUCH_SIZE, alignItems: 'center', justifyContent: 'center' },
  flip: {
    width: FLIP_SIZE,
    height: FLIP_SIZE,
    borderRadius: radius.smallControl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flipPressed: { backgroundColor: colors.background.pressed },
  // Always takes its height, so the fee arriving with the quote does not shift the layout.
  networkFeeLine: { minHeight: NETWORK_FEE_HEIGHT, marginTop: spacing.space16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.space8 },
  // Alerts and keypad, docked above the footer button.
  dock: { gap: spacing.space12 },
  reviewBody: { gap: spacing.space12, paddingBottom: spacing.space4 },
  reviewCard: { gap: spacing.space4, borderRadius: radius.surface, paddingHorizontal: spacing.space16, paddingVertical: spacing.space20, backgroundColor: colors.background.subtle },
  reviewAmount: { fontFamily: fontFamily.bold, fontSize: 24, lineHeight: 30, letterSpacing: -0.4 },
  showMore: { alignSelf: 'center', alignItems: 'center', justifyContent: 'center', minHeight: sizes.touchTarget, paddingHorizontal: spacing.space12 },
  reviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    minHeight: sizes.touchTarget + spacing.space4,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  reviewRowLabel: { flexShrink: 0 },
  reviewRowValue: { flex: 1 },
  // Label above the value, without a rule under it.
  reviewRowStacked: { gap: spacing.space4, paddingVertical: spacing.space8 },
  reviewActions: { flexDirection: 'row', gap: spacing.space8, marginTop: spacing.space4 },
  reviewConfirm: { flex: 1 },
  pendingIcon: {
    width: 64,
    height: 64,
    borderRadius: radius.circle,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background.subtle,
  },
  pendingBody: { gap: spacing.space24 },
  // About 72pt between the title and the description, as drawn.
  pendingDescription: { marginTop: 48 },
  sheetListContent: { gap: spacing.space16, paddingBottom: spacing.space8 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.space12 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.space8, minHeight: 28 },
  // "Suggested" reads as a row title over a hairline, as drawn.
  sectionHeaderStrong: { paddingBottom: spacing.space12, borderBottomWidth: 1, borderBottomColor: colors.border.subtle },
  sectionHeaderTrailing: { flexShrink: 1 },
  quickTokens: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.space8 },
  // Text-only pills, about a quarter of the row each as drawn.
  quickToken: {
    minWidth: 76,
    height: sizes.control - 4,
    borderRadius: radius.circle,
    paddingHorizontal: spacing.space16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background.subtle,
  },
  quickTokenPressed: { backgroundColor: colors.background.pressed },
  quickTokenLabel: { fontFamily: fontFamily.semiBold },
  skeletons: { gap: spacing.space8, paddingTop: spacing.space8 },
  tokenRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    minHeight: sizes.assetRow,
    paddingVertical: spacing.space8,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  tokenRowPressed: { backgroundColor: colors.background.pressed },
  tokenRowText: { flex: 1, gap: 2 },
  tokenRowTitle: { flexDirection: 'row', alignItems: 'center', gap: spacing.space8 },
  tokenRowName: { flexShrink: 1 },
  tokenRowBalance: { flexShrink: 0, maxWidth: '40%', alignItems: 'flex-end' },
  settingsContent: { gap: spacing.space16 },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space8,
    minHeight: sizes.assetRow,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  settingRowPressed: { backgroundColor: colors.background.pressed },
  settingLabel: { flex: 1 },
  // Overlays SheetFrame's blank title row (one largeTitle line, 16pt above the content); the sheet has no close button.
  settingsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: sizes.touchTarget,
    marginTop: -((typography.largeTitle.lineHeight ?? 0) + spacing.space16),
    marginLeft: -spacing.space8,
  },
  settingsHeaderTitle: { flexShrink: 1 },
  // Tight gaps leave the 56pt value room between the buttons.
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space4,
    minHeight: 104,
    paddingHorizontal: spacing.space8,
    borderRadius: radius.surface,
    backgroundColor: colors.background.subtle,
  },
  stepperValue: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.space4 },
  stepperInput: {
    flex: 1,
    minWidth: 0,
    padding: 0,
    textAlign: 'center',
    color: colors.text.primary,
    fontFamily: fontFamily.bold,
    fontSize: 56,
    lineHeight: 64,
    letterSpacing: -1.5,
  },
  // Five or more characters, e.g. "12.50", still fit between the buttons.
  stepperInputLong: { fontSize: 44, lineHeight: 52, letterSpacing: -1 },
  // Plain-text Auto toggle.
  autoToggle: { minHeight: sizes.touchTarget, paddingHorizontal: spacing.space4, borderRadius: radius.smallControl, alignItems: 'center', justifyContent: 'center' },
  autoTogglePressed: { backgroundColor: colors.background.pressed },
}));
