import { act, fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { Platform, View } from 'react-native';

import { SHEET_EXIT_MS, SHEET_ROUTE } from '../../../src/components/molecules';
import { useScreenshotWarning } from '../../../src/hooks/use-screenshot-warning';
import { OnTopNavigation } from '../../../src/hooks/use-when-on-top';
import NativeAdenaScreenshot from '../../../src/native/NativeAdenaScreenshot';
import { createMockNavigation, MockNavigation } from '../../helpers/render-screen';
import { wrapPage } from '../components/pages/render-page';

jest.mock('../../../src/native/NativeAdenaScreenshot', () => ({
  __esModule: true,
  default: jest.requireActual<typeof import('../../helpers/fake-screenshot')>('../../helpers/fake-screenshot').fakeScreenshot(),
}));

const native = NativeAdenaScreenshot as unknown as ReturnType<typeof import('../../helpers/fake-screenshot').fakeScreenshot>;

let afterWarning: (step: () => void) => void;

const Screen = ({ navigation, shown }: { navigation: MockNavigation; shown: boolean }) => {
  const screenshot = useScreenshotWarning(navigation as unknown as OnTopNavigation, 'own', shown);

  afterWarning = screenshot.afterWarning;
  return <View>{screenshot.warning}</View>;
};

const setup = async (shown = true) => {
  const navigation = createMockNavigation();
  const result = await render(wrapPage(<Screen navigation={navigation} shown={shown} />));

  return { ...result, navigation };
};

const takeScreenshot = () => act(async () => native.take());
const warning = () => screen.queryByText('Screenshot taken');

// Leaving for another screen, or for a sheet drawn over this one.
const blur = async (navigation: MockNavigation, to: string): Promise<void> => {
  navigation.isFocused.mockReturnValue(false);
  navigation.getState.mockReturnValue({ index: 1, routes: [{ key: 'own', name: 'Screen' }, { key: to, name: to }] });
  await act(async () => navigation.emit('blur'));
};

const focus = async (navigation: MockNavigation): Promise<void> => {
  navigation.isFocused.mockReturnValue(true);
  navigation.getState.mockReturnValue(undefined);
  await act(async () => navigation.emit('focus'));
  await act(async () => jest.advanceTimersByTime(SHEET_EXIT_MS));
};

describe('useScreenshotWarning', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    native.listeners.clear();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('warns after a screenshot until acknowledged, and again for the next one', async () => {
    await setup();
    expect(warning()).toBeNull();

    await takeScreenshot();
    expect(screen.getByText('Anyone with this screenshot can take your funds. Delete it from Photos, and from iCloud Photos if it syncs.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'OK' }));
    expect(warning()).toBeNull();

    await takeScreenshot();
    expect(warning()).toBeTruthy();
  });

  it('stays quiet while no secret is shown', async () => {
    await setup(false);

    await takeScreenshot();

    expect(warning()).toBeNull();
  });

  it('keeps the warning when the secret is hidden afterwards', async () => {
    const { navigation, rerender } = await setup();

    await takeScreenshot();
    await rerender(wrapPage(<Screen navigation={navigation} shown={false} />));

    expect(warning()).toBeTruthy();
  });

  it('stays quiet while another screen is in front', async () => {
    const { navigation } = await setup();

    await blur(navigation, 'Settings');
    await takeScreenshot();
    await focus(navigation);

    expect(warning()).toBeNull();
  });

  it('drops the warning when the screen is left', async () => {
    const { navigation } = await setup();

    await takeScreenshot();
    await blur(navigation, 'Settings');
    await focus(navigation);

    expect(warning()).toBeNull();
  });

  it('waits for a sheet over the screen to close', async () => {
    const { navigation } = await setup();

    await blur(navigation, SHEET_ROUTE);
    await takeScreenshot();
    expect(warning()).toBeNull();

    await focus(navigation);
    expect(warning()).toBeTruthy();
  });

  it('shows the warning only after the sheet has had time to leave', async () => {
    const { navigation } = await setup();

    await blur(navigation, SHEET_ROUTE);
    await takeScreenshot();
    navigation.isFocused.mockReturnValue(true);
    await act(async () => navigation.emit('focus'));
    await act(async () => jest.advanceTimersByTime(SHEET_EXIT_MS - 1));
    // Another screenshot while the sheet is leaving must not bring the dialog forward.
    await takeScreenshot();
    expect(warning()).toBeNull();

    await act(async () => jest.advanceTimersByTime(1));
    expect(warning()).toBeTruthy();
  });

  it('ignores a sheet that covers a screen pushed over it', async () => {
    const { navigation } = await setup();

    navigation.isFocused.mockReturnValue(false);
    navigation.getState.mockReturnValue({ index: 2, routes: [{ key: 'own', name: 'Screen' }, { key: 'next', name: 'Next' }, { key: 'sheet', name: SHEET_ROUTE }] });
    await takeScreenshot();
    await focus(navigation);

    expect(warning()).toBeNull();
  });

  it('runs a leaving step at once when no warning is pending', async () => {
    await setup();
    const step = jest.fn();

    await act(async () => afterWarning(step));

    expect(step).toHaveBeenCalledTimes(1);
  });

  it.each(['OK', 'Close'])('runs a leaving step once after %s', async (button) => {
    await setup();
    const step = jest.fn();

    await takeScreenshot();
    await act(async () => afterWarning(step));
    expect(step).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole('button', { name: button }));
    await takeScreenshot();
    await fireEvent.press(screen.getByRole('button', { name: 'OK' }));

    expect(step).toHaveBeenCalledTimes(1);
  });

  it('keeps the warning and its step while another screen is in front', async () => {
    const { navigation } = await setup();
    const step = jest.fn();

    await takeScreenshot();
    await act(async () => afterWarning(step));
    await blur(navigation, 'DappRequest');
    expect(warning()).toBeNull();
    await focus(navigation);

    await fireEvent.press(screen.getByRole('button', { name: 'OK' }));
    expect(step).toHaveBeenCalledTimes(1);
  });

  it('runs a leaving step at once on Android', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await setup();
    const step = jest.fn();

    await takeScreenshot();
    await act(async () => afterWarning(step));

    expect(step).toHaveBeenCalledTimes(1);
  });

  it('stops listening on unmount', async () => {
    const { unmount } = await setup();

    await unmount();

    expect(native.listeners.size).toBe(0);
  });

  it('never listens on Android', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await setup();

    await takeScreenshot();

    expect(native.listeners.size).toBe(0);
    expect(warning()).toBeNull();
  });
});
