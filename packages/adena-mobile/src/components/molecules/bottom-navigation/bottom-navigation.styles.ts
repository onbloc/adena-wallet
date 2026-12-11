import { makeStyles, radius, sizes } from '../../../theme';

export const useStyles = makeStyles(colors => ({
  // Only the pill and the action paint; the gap between them lets touches reach the content.
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: sizes.screenInset,
  },
  // Flat pill of edge-to-edge 56pt destinations, as in the design.
  destinations: {
    flexDirection: 'row',
    borderRadius: radius.circle,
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
