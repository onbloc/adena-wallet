import { render, screen } from '@testing-library/react-native';
import React from 'react';

import { Sparkline, toSparklinePath } from '../../../../src/components/molecules';

describe('toSparklinePath', () => {
  it('maps the lowest value to the bottom and the highest to the top, inset by half the stroke', () => {
    expect(toSparklinePath([1, 3, 2], 101.5, 31.5)).toBe('M0.8,30.8 L50.8,0.8 L100.8,15.8');
  });

  it('keeps a flat series at mid-height and skips non-finite values', () => {
    expect(toSparklinePath([5, NaN, 5], 11.5, 20)).toBe('M0.8,10.0 L10.8,10.0');
  });

  it('returns null for fewer than two points', () => {
    expect(toSparklinePath([], 10, 10)).toBeNull();
    expect(toSparklinePath([1], 10, 10)).toBeNull();
  });
});

describe('Sparkline', () => {
  it('renders a labelled line, or nothing without enough points', async () => {
    const { rerender } = await render(<Sparkline values={[1, 2]} color='#0a0' accessibilityLabel='Portfolio value today' />);

    expect(screen.getByLabelText('Portfolio value today')).toBeTruthy();

    await rerender(<Sparkline values={[1]} color='#0a0' accessibilityLabel='Portfolio value today' />);
    expect(screen.queryByLabelText('Portfolio value today')).toBeNull();
  });
});
