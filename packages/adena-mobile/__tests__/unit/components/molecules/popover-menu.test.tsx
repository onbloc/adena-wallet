import { act, fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { Dimensions, StyleSheet } from 'react-native';

import { Text } from '../../../../src/components/atoms';
import { PopoverMenu } from '../../../../src/components/molecules';

const trigger = { x: 16, width: 165 };

describe('PopoverMenu', () => {
  beforeEach(() => {
    const { default: nativeMethods } = jest.requireActual<{ default: { measureInWindow: jest.Mock } }>('@react-native/jest-preset/jest/MockNativeMethods');

    nativeMethods.measureInWindow.mockImplementation((callback: (x: number, y: number, width: number, height: number) => void) => callback(trigger.x, 300, trigger.width, 200));
  });

  it('opens a card menu just above the card, left-aligned with it', async () => {
    await render(
      <PopoverMenu
        items={[{ key: 'hide', label: 'Hide NFT', onPress: jest.fn() }]}
        renderTrigger={open => <Text onPress={open}>Card</Text>}
      />,
    );
    await fireEvent.press(screen.getByText('Card'));
    const menu = screen.getByTestId('popover-menu');

    await act(async () => fireEvent(menu, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 240, height: 48 } } }));
    const style = StyleSheet.flatten(screen.getByTestId('popover-menu').props.style);

    expect(style.left).toBe(trigger.x);
    expect(style.top).toBe(300 - 10 - 48);
    // The pressed card is drawn again over the scrim.
    expect(screen.getAllByText('Card', { includeHiddenElements: true })).toHaveLength(2);
  });

  it('keeps a card menu on screen near the right edge', async () => {
    const windowWidth = Dimensions.get('window').width;

    trigger.x = windowWidth - 100;

    await render(
      <PopoverMenu
        items={[{ key: 'hide', label: 'Hide NFT', onPress: jest.fn() }]}
        renderTrigger={open => <Text onPress={open}>Card</Text>}
      />,
    );
    await fireEvent.press(screen.getByText('Card'));
    const menu = screen.getByTestId('popover-menu');

    await act(async () => fireEvent(menu, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 240, height: 48 } } }));
    const style = StyleSheet.flatten(screen.getByTestId('popover-menu').props.style);

    expect(windowWidth - style.left - 240).toBeGreaterThanOrEqual(8);
    trigger.x = 16;
  });
});
