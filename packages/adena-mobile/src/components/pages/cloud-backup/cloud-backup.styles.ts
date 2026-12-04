import { makeStyles, radius, spacing } from '../../../theme';

const BADGE_SIZE = 56;

export const useStyles = makeStyles(colors => ({
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.space16 },
  badge: {
    width: BADGE_SIZE,
    height: BADGE_SIZE,
    borderRadius: radius.circle,
    backgroundColor: colors.background.subtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTexts: { flex: 1, gap: spacing.space4 },
  items: { gap: spacing.space8 },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space12,
    minHeight: 72,
    paddingHorizontal: spacing.space16,
    borderRadius: radius.surface,
    backgroundColor: colors.background.subtle,
  },
  itemLabel: { flex: 1 },
  note: { flexDirection: 'row', gap: spacing.space12 },
  noteTexts: { flex: 1, gap: spacing.space4 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: spacing.space32 },
  footer: { gap: spacing.space8 },
  sheetActions: { flexDirection: 'row', gap: spacing.space12, marginTop: spacing.space8 },
  sheetAction: { flex: 1 },
  strength: { marginTop: -spacing.space8, gap: spacing.space4 },
  meter: { flexDirection: 'row', gap: spacing.space4 },
  meterSegment: { flex: 1, height: 4, borderRadius: radius.circle, backgroundColor: colors.border.subtle },
}));
