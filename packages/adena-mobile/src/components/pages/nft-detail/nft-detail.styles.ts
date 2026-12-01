import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  hero: { flexDirection: 'row', gap: spacing.space12 },
  image: { width: '45%' },
  heroTexts: { flex: 1, gap: spacing.space12 },
  collection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.space8,
    paddingBottom: spacing.space8,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  pressed: { opacity: 0.6 },
  collectionTexts: { flex: 1, gap: 2 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.space12,
    paddingVertical: spacing.space12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  rowValue: { flexShrink: 1 },
  traitsSection: { gap: spacing.space12 },
  traits: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.space12 },
  trait: { width: '47%', padding: spacing.space16, borderRadius: radius.surface, backgroundColor: colors.background.subtle, gap: spacing.space12 },
}));
