import { makeStyles, spacing } from '../../../theme';

// The 394 x 385 hologram sits 52pt below the top edge; the wordmark centre sits 52pt above the screen centre.
export const HOLOGRAM_WIDTH = 394;
export const HOLOGRAM_HEIGHT = 385;
const HOLOGRAM_TOP = 52;
const BRAND_OFFSET = 52;

export const WORDMARK_WIDTH = 223;

export const useStyles = makeStyles(() => ({
  hologram: { position: 'absolute', top: HOLOGRAM_TOP, left: 0, right: 0, alignItems: 'center' },
  brand: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', paddingBottom: BRAND_OFFSET * 2 },
  terms: { paddingHorizontal: spacing.space16, paddingTop: spacing.space4 },
}));
