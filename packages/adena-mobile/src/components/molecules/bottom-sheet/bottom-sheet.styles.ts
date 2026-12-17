import { makeStyles, radius, spacing } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  sheet: {
    backgroundColor: colors.background.surface,
    paddingHorizontal: spacing.space24,
    paddingTop: spacing.space12,
    gap: spacing.space20,
  },
  handle: {
    alignSelf: 'center',
    width: 32,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border.subtle,
  },
  // Grabber and heading; the sheet's gap would otherwise split them from the drag target.
  dragArea: { gap: spacing.space20 },
  heading: { gap: spacing.space12 },
  iconTile: {
    width: 44,
    height: 44,
    borderRadius: radius.input,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background.subtle,
  },
  content: { gap: spacing.space20 },
  // iOS JS sheet: lets the content give way under the keyboard height cap, so a list inside it scrolls instead
  // of being clipped.
  shrinkable: { flexShrink: 1, minHeight: 0 },
}));
