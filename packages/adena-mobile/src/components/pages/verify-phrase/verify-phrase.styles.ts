import { fontFamily, makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  heading: { gap: spacing.space12, marginBottom: spacing.space8 },
  card: {
    flexDirection: 'row',
    gap: spacing.space12,
    paddingVertical: spacing.space12,
    paddingHorizontal: spacing.space16,
    borderRadius: radius.surface,
    backgroundColor: colors.background.subtle,
  },
  column: { flex: 1 },
  slot: { flexDirection: 'row', alignItems: 'center', gap: spacing.space8, minHeight: 32 },
  slotIndex: { minWidth: 20, fontSize: 14 },
  slotWord: { flex: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.space8 },
  // Four chips a row.
  chip: {
    flexBasis: '22%',
    flexGrow: 1,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.space8,
    borderRadius: radius.circle,
    backgroundColor: colors.action.secondary,
  },
  chipPressed: { backgroundColor: colors.action.secondaryPressed },
  chipUsed: { opacity: 0.6 },
  chipLabel: { fontFamily: fontFamily.semiBold },
}));
