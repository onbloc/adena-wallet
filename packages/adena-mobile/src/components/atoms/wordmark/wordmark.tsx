import React, { ReactElement, useId } from 'react';
import { View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { assets } from '../../../assets';
import { useThemeColors } from '../../../theme';

export interface WordmarkProps {
  color?: string;
}

const TILE_SIZE = 84;
const TILE_RADIUS = 15.75;
const GLYPH_WIDTH = 63.865;
const GLYPH_HEIGHT = 58.311;
const LOGOTYPE_WIDTH = 156.887;
const LOGOTYPE_HEIGHT = 38.672;
const GAP = 12;

const Glyph = assets.adenaGlyph;
const Logotype = assets.adenaLogotype;

// The Adena app-icon tile above the "adena" logotype. The logotype follows the theme; the tile is always dark.
export const Wordmark = ({ color }: WordmarkProps): ReactElement => {
  const colors = useThemeColors();
  const gradientId = `wordmark-tile-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  return (
    <View style={{ alignItems: 'center', gap: GAP }} accessible accessibilityRole='image' accessibilityLabel='Adena'>
      <View style={{ width: TILE_SIZE, height: TILE_SIZE, alignItems: 'center', justifyContent: 'center' }}>
        <Svg width={TILE_SIZE} height={TILE_SIZE} style={{ position: 'absolute' }}>
          <Defs>
            {/* A 44° ramp from near-black at the bottom left to a soft gray at the top right. */}
            <LinearGradient id={gradientId} x1='0.8' y1='84.8' x2='83.2' y2='-0.8' gradientUnits='userSpaceOnUse'>
              <Stop offset='0.03' stopColor='#121212' />
              <Stop offset='1' stopColor='#464646' />
            </LinearGradient>
          </Defs>
          <Rect width={TILE_SIZE} height={TILE_SIZE} rx={TILE_RADIUS} fill={`url(#${gradientId})`} />
        </Svg>
        <Glyph width={GLYPH_WIDTH} height={GLYPH_HEIGHT} />
      </View>
      <Logotype width={LOGOTYPE_WIDTH} height={LOGOTYPE_HEIGHT} color={color ?? colors.text.primary} />
    </View>
  );
};
