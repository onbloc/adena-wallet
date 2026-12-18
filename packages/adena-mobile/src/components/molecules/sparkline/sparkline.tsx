import React, { ReactElement } from 'react';
import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

export interface SparklineProps {
  values: number[];
  color: string;
  width?: number;
  height?: number;
  accessibilityLabel?: string;
}

const STROKE = 1.5;

// Scales a series into an SVG path inside width x height, inset by half the stroke; flat series sit mid-height.
export const toSparklinePath = (values: number[], width: number, height: number): string | null => {
  const finite = values.filter(Number.isFinite);

  if (finite.length < 2) {
    return null;
  }

  const min = Math.min(...finite);
  const span = Math.max(...finite) - min;
  const inner = height - STROKE;
  const step = (width - STROKE) / (finite.length - 1);

  return finite
    .map((value, index) => {
      const x = STROKE / 2 + index * step;
      const y = span === 0 ? height / 2 : STROKE / 2 + inner - ((value - min) / span) * inner;

      return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
};

// Small trend line without axes or a last-value dot; renders nothing for fewer than two points.
export const Sparkline = ({ values, color, width = 96, height = 32, accessibilityLabel }: SparklineProps): ReactElement | null => {
  const path = toSparklinePath(values, width, height);

  if (!path) {
    return null;
  }

  return (
    <View accessibilityRole='image' accessibilityLabel={accessibilityLabel} style={{ width, height }} testID='sparkline'>
      <Svg width={width} height={height}>
        <Path d={path} stroke={color} strokeWidth={STROKE} fill='none' strokeLinejoin='round' strokeLinecap='round' />
      </Svg>
    </View>
  );
};
