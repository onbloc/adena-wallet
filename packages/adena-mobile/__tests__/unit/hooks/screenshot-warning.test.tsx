import { act, fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { Keyboard, Platform } from 'react-native';

import { ScreenshotWarningHost } from '../../../src/app/screenshot-warning-host';
import { SHEET_ROUTE } from '../../../src/components/molecules';
import { EXPOSURE_GRACE_MS, useScreenshotWarning } from '../../../src/hooks/use-screenshot-warning';
import { OnTopNavigation } from '../../../src/hooks/use-when-on-top';
import NativeAdenaScreenshot from '../../../src/native/NativeAdenaScreenshot';
import { createMockNavigation, MockNavigation } from '../../helpers/render-screen';
import { wrapPage } from '../components/pages/render-page';

jest.mock('../../../src/native/NativeAdenaScreenshot', () => ({
  __esModule: true,
  default: jest.requireActual<typeof import('../../helpers/fake-screenshot')>('../../helpers/fake-screenshot').fakeScreenshot(),
}));

const native = NativeAdenaScreenshot as unknown as ReturnType<typeof import('../../helpers/fake-screenshot').fakeScreenshot>;

const Screen = ({ navigation, shown }: { navigation: MockNavigation; shown: boolean }) => {
  useScreenshotWarning(navigation as unknown as OnTopNavigation, 'own', shown);
  return null;
};

const tree = (navigation: MockNavigation, shown: boolean, mounted = true) => wrapPage(
  <>
    {mounted && <Screen navigation={navigation} shown={shown} />}
    <ScreenshotWarningHost />
  </>,
);

const setup = async (shown = true) => {
  const navigation = createMockNavigation();
  const result = await render(tree(navigation, shown));

  return { ...result, navigation };
};

const takeScreenshot = () => act(async () => native.take());
const wait = (ms: number) => act(async () => jest.advanceTimersByTime(ms));
const warning = () => screen.queryByText('Screenshot taken');

// Leaving for another screen, or for a sheet drawn over this one.
const blur = async (navigation: MockNavigation, to: string): Promise<void> => {
  navigation.isFocused.mockReturnValue(false);
  navigation.getState.mockReturnValue({ index: 1, routes: [{ key: 'own', name: 'Screen' }, { key: to, name: to }] });
  await act(async () => navigation.emit('blur'));
};

describe('screenshot warning', () => {
  let now = Date.now();

  beforeEach(() => {
    // Each case starts well past the exposure of the one before.
    now += 60_000;
    jest.useFakeTimers({ now });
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
    expect(screen.getByText('Anyone with this screenshot can take your funds. Delete it from Photos, then from Recently Deleted.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'OK' }));
    expect(warning()).toBeNull();

    await takeScreenshot();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(warning()).toBeNull();
  });

  it('closes the keyboard only when it warns', async () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    const { navigation, rerender } = await setup(false);

    await takeScreenshot();
    expect(dismiss).not.toHaveBeenCalled();

    await rerender(tree(navigation, true));
    await takeScreenshot();
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it('stays quiet while no secret is shown', async () => {
    await setup(false);

    await takeScreenshot();

    expect(warning()).toBeNull();
  });

  it('keeps the warning when the screen is left and removed', async () => {
    const { navigation, rerender } = await setup();

    await takeScreenshot();
    await blur(navigation, 'Settings');
    await rerender(tree(navigation, true, false));
    await wait(EXPOSURE_GRACE_MS);

    expect(warning()).toBeTruthy();
  });

  it.each(['hidden', 'left', 'removed'])('warns when the report arrives just after the secret was %s', async (how) => {
    const { navigation, rerender } = await setup();

    if (how === 'left') {
      await blur(navigation, 'Settings');
    }
    else {
      await rerender(tree(navigation, false, how === 'hidden'));
    }

    await wait(EXPOSURE_GRACE_MS - 1);
    await takeScreenshot();

    expect(warning()).toBeTruthy();
  });

  it.each(['hidden', 'left'])('stays quiet long after the secret was %s', async (how) => {
    const { navigation, rerender } = await setup();

    if (how === 'left') {
      await blur(navigation, 'Settings');
    }
    else {
      await rerender(tree(navigation, false));
    }

    await wait(EXPOSURE_GRACE_MS);
    await takeScreenshot();

    expect(warning()).toBeNull();
  });

  it('warns while its own sheet covers the screen', async () => {
    const { navigation } = await setup();

    await blur(navigation, SHEET_ROUTE);
    await wait(EXPOSURE_GRACE_MS);
    await takeScreenshot();

    expect(warning()).toBeTruthy();
  });

  it('ignores a sheet that covers a screen pushed over it', async () => {
    const { navigation } = await setup();

    navigation.isFocused.mockReturnValue(false);
    navigation.getState.mockReturnValue({ index: 2, routes: [{ key: 'own', name: 'Screen' }, { key: 'next', name: 'Next' }, { key: 'sheet', name: SHEET_ROUTE }] });
    await takeScreenshot();

    expect(warning()).toBeNull();
  });

  it('never listens on Android', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await setup();

    await takeScreenshot();

    expect(native.listeners.size).toBe(0);
    expect(warning()).toBeNull();
  });

  it('stops listening on unmount', async () => {
    const { unmount } = await setup();

    await unmount();

    expect(native.listeners.size).toBe(0);
  });
});
