import { act, fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { Dimensions, StyleSheet, View } from 'react-native';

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

  type Measure = (callback: (x: number, y: number, width: number, height: number) => void) => void;
  // open() measures the card first, then the viewport it scrolls in.
  const measureCardThenViewport = (card: number[], viewport: number[]): void => {
    const { default: nativeMethods } = jest.requireActual<{ default: { measureInWindow: jest.Mock<void, Parameters<Measure>> } }>('@react-native/jest-preset/jest/MockNativeMethods');

    nativeMethods.measureInWindow
      .mockImplementationOnce(callback => callback(card[0], card[1], card[2], card[3]))
      .mockImplementationOnce(callback => callback(viewport[0], viewport[1], viewport[2], viewport[3]));
  };

  const renderClipped = async (): Promise<void> => {
    const viewportRef = React.createRef<React.ComponentRef<typeof View>>();

    await render(
      <View ref={viewportRef}>
        <PopoverMenu
          items={[{ key: 'hide', label: 'Hide NFT', onPress: jest.fn() }]}
          renderTrigger={open => <Text onPress={open}>Card</Text>}
          clipRef={viewportRef}
        />
      </View>,
    );
  };

  it('cuts the lit card to the part visible in its scroll viewport', async () => {
    // The card's top 50pt has scrolled under the header that ends at y=350.
    measureCardThenViewport([16, 300, 165, 200], [0, 350, 400, 600]);
    await renderClipped();
    await fireEvent.press(screen.getByText('Card'));

    const lifted = screen.getByTestId('popover-lifted', { includeHiddenElements: true });
    const clip = StyleSheet.flatten(lifted.props.style);
    const card = StyleSheet.flatten(lifted.children[0] && typeof lifted.children[0] !== 'string' ? lifted.children[0].props.style : {});

    expect(clip).toMatchObject({ top: 350, left: 16, width: 165, height: 150, overflow: 'hidden' });
    expect(card).toMatchObject({ top: -50, left: 0, width: 165, height: 200 });
  });

  it('draws no lit card when none of it is visible in its viewport', async () => {
    measureCardThenViewport([16, 100, 165, 200], [0, 350, 400, 600]);
    await renderClipped();
    await fireEvent.press(screen.getByText('Card'));

    expect(screen.queryByTestId('popover-lifted', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByTestId('popover-menu')).toBeTruthy();
  });
});
