import { makeStyles, radius, sizes, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  // Only the pill and the action paint; the gap between them lets touches reach the content.
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: sizes.screenInset,
  },
  // Bordered pill holding the 70 x 44 destinations, as in the design.
  destinations: {
    width: sizes.bottomNavigationPillWidth,
    // Narrower than 242pt on small screens, so the swap action keeps its place inside the side insets.
    flexShrink: 1,
    height: sizes.bottomNavigation,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.space4 + 2,
    borderRadius: radius.circle,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    backgroundColor: colors.background.surface,
  },
  action: {
    marginLeft: 'auto',
    borderRadius: radius.circle,
    shadowColor: colors.overlay.shadow,
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 12,
    shadowOpacity: 0.1,
    elevation: 4,
  },
}));
