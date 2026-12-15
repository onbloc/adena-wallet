import { makeStyles, spacing } from '../../../theme';

// welcome-arc.png is 390 x 330; it spans the screen width from the top edge.
export const ARC_ASPECT = 390 / 330;

export const useStyles = makeStyles(() => ({
  brand: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: spacing.space32 },
  tokens: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.space24, marginBottom: spacing.space24 },
  terms: { paddingHorizontal: spacing.space16, paddingTop: spacing.space4 },
}));
