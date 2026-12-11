import { composeStories, setProjectAnnotations } from '@storybook/react';
import { render, screen } from '@testing-library/react-native';
import React from 'react';
import { StyleSheet } from 'react-native';

import preview from '../../../../.storybook/preview';
import * as stories from '../../../../src/components/pages/swap/swap.stories';

setProjectAnnotations(preview);
const { SelectToken } = composeStories(stories);

describe('SwapPage', () => {
  it('gives the flip arrow a 48pt tall touch target while drawing it at 32pt', async () => {
    await render(<SelectToken />);
    const flip = screen.getByTestId('swap-flip');
    const touch = StyleSheet.flatten(flip.props.style);
    const row = StyleSheet.flatten(flip.parent?.props.style);

    // The pressable draws the arrow box as its only child.
    const box = flip.children[0] as unknown as { props: { style: unknown } };

    expect(touch.height).toBe(48);
    expect(StyleSheet.flatten(box.props.style as never)).toMatchObject({ width: 32, height: 32 });
    // The row holding it is as tall, so the extra height is not cut off by its parent.
    expect(row.height).toBe(48);
    expect(screen.getByLabelText('Switch tokens')).toBeTruthy();
  });
});
