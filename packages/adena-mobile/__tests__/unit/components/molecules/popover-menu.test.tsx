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

  it('keeps a menu opened from a left-column card on screen', async () => {
    const windowWidth = Dimensions.get('window').width;

    await render(
      <PopoverMenu
        items={[{ key: 'hide', label: 'Hide NFT', onPress: jest.fn() }]}
        renderTrigger={open => <Text onPress={open}>Card</Text>}
      />,
    );
    await fireEvent.press(screen.getByText('Card'));
    const menu = screen.getByTestId('popover-menu');

    await act(async () => fireEvent(menu, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 200, height: 48 } } }));
    const style = StyleSheet.flatten(screen.getByTestId('popover-menu').props.style);

    expect(windowWidth - style.right - 200).toBeGreaterThanOrEqual(8);
  });
});
