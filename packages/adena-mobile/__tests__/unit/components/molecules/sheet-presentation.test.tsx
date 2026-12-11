import { act, fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { Dimensions, Keyboard, KeyboardEvent, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Text } from '../../../../src/components/atoms';
import { SheetFrame, SheetPresentation } from '../../../../src/components/molecules';

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, left: 0, right: 0, bottom: 34 } };

const renderSheet = async (dismissible: boolean, onDismiss = jest.fn()) => {
  await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <SheetPresentation dismissible={dismissible} onDismiss={onDismiss}><Text>Body</Text></SheetPresentation>
    </SafeAreaProvider>,
  );
  await fireEvent(screen.getByTestId('sheet-presentation'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 320 } } });
  await act(async () => jest.advanceTimersByTime(500));

  return onDismiss;
};

describe('SheetPresentation', () => {
  beforeEach(() => jest.useFakeTimers());

  afterEach(() => jest.useRealTimers());

  it('attaches the sheet to the bottom and both sides, rounding only the top corners', async () => {
    await renderSheet(true);
    const style = StyleSheet.flatten(screen.getByTestId('sheet-presentation').props.style);

    expect(style).toMatchObject({ borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: Dimensions.get('window').height - 47 - 12 });
    expect(style.marginHorizontal ?? style.marginBottom ?? style.bottom).toBeUndefined();
    expect(style.borderBottomLeftRadius).toBeUndefined();
  });

  it('slides away and reports a dismissal when the scrim is tapped', async () => {
    const onDismiss = await renderSheet(true);

    await fireEvent.press(screen.getByTestId('sheet-scrim'));
    expect(onDismiss).not.toHaveBeenCalled();
    await act(async () => jest.advanceTimersByTime(500));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('stays while not dismissible', async () => {
    const onDismiss = await renderSheet(false);

    await fireEvent.press(screen.getByTestId('sheet-scrim'));
    await act(async () => jest.advanceTimersByTime(500));
    expect(onDismiss).not.toHaveBeenCalled();
    expect(screen.getByTestId('sheet-presentation').props.onAccessibilityEscape).toBeUndefined();
  });

  it('closes by dragging the grabber and title only, never the scrolling content', async () => {
    await render(
      <SafeAreaProvider initialMetrics={metrics}>
        <SheetPresentation dismissible onDismiss={jest.fn()}>
          <SheetFrame title='Tokens' onClose={jest.fn()}>
            <ScrollView testID='sheet-content'><Text>Row</Text></ScrollView>
          </SheetFrame>
        </SheetPresentation>
      </SafeAreaProvider>,
    );

    expect(screen.getByTestId('sheet-drag-area').props.onMoveShouldSetResponder).toEqual(expect.any(Function));
    expect(screen.getByTestId('sheet-presentation').props.onMoveShouldSetResponder).toBeUndefined();
    expect(screen.getByTestId('sheet-content').props.onMoveShouldSetResponder).toBeUndefined();
  });

  it('keeps the keyboard height cap until the sheet is back down', async () => {
    const handlers: Record<string, (event: KeyboardEvent) => void> = {};
    const spy = jest.spyOn(Keyboard, 'addListener').mockImplementation((name, handler) => {
      handlers[name] = handler as (event: KeyboardEvent) => void;
      return { remove: jest.fn() } as unknown as ReturnType<typeof Keyboard.addListener>;
    });
    const fullHeight = Dimensions.get('window').height - 47 - 12;
    const maxHeight = (): number => StyleSheet.flatten(screen.getByTestId('sheet-presentation').props.style).maxHeight;
    const keyboardEvent = (height: number) => ({ duration: 250, endCoordinates: { height } }) as KeyboardEvent;

    await renderSheet(true);
    await act(async () => handlers.keyboardWillShow(keyboardEvent(290)));
    expect(maxHeight()).toBe(fullHeight - 290);

    await act(async () => handlers.keyboardWillHide(keyboardEvent(0)));
    expect(maxHeight()).toBe(fullHeight - 290);
    await act(async () => jest.advanceTimersByTime(500));
    expect(maxHeight()).toBe(fullHeight);

    spy.mockRestore();
  });
});
