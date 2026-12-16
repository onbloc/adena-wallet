import { act, fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ToastHost } from '../../../src/app/toast-host';
import { HapticKind } from '../../../src/domain/haptics';
import { HapticsContext } from '../../../src/hooks/use-haptics';
import { useToastStore } from '../../../src/stores/toast.store';

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 20 } };
const renderHost = () => render(<SafeAreaProvider initialMetrics={metrics}><ToastHost /></SafeAreaProvider>);

describe('ToastHost', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    useToastStore.setState({ toast: null });
  });

  afterEach(() => jest.useRealTimers());

  it('renders nothing without a toast', async () => {
    await renderHost();
    expect(screen.queryByText(/./)).toBeNull();
  });

  it('auto-dismisses after 3 seconds', async () => {
    await renderHost();
    await act(async () => useToastStore.getState().show('Copied', 'success'));
    expect(screen.getByText('Copied')).toBeTruthy();
    await act(async () => {
      jest.advanceTimersByTime(2999);
    });
    expect(screen.getByText('Copied')).toBeTruthy();
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(screen.queryByText('Copied')).toBeNull();
  });

  it('restarts the timer for a new toast and dismisses a bottom toast on press', async () => {
    await renderHost();
    await act(async () => useToastStore.getState().show('First'));
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    await act(async () => useToastStore.getState().show('Second', 'error', { placement: 'bottom' }));
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(screen.getByText('Second')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Dismiss' }));
    expect(useToastStore.getState().toast).toBeNull();
  });
});

describe('ToastHost top banner', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    useToastStore.setState({ toast: null });
  });

  afterEach(() => jest.useRealTimers());

  it('shows a top banner below the status bar without a dismiss button and still times out', async () => {
    await render(<SafeAreaProvider initialMetrics={{ ...metrics, insets: { ...metrics.insets, top: 47 } }}><ToastHost /></SafeAreaProvider>);
    await act(async () => useToastStore.getState().show('Sent 1 GNOT to Alice', 'success', { placement: 'top' }));

    expect(screen.getByText('Sent 1 GNOT to Alice')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
    expect(screen.getByTestId('toast-banner')).toHaveStyle({ top: 55 });
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    expect(screen.queryByText('Sent 1 GNOT to Alice')).toBeNull();
  });

  it('shows a toast without a placement as the top banner', async () => {
    await renderHost();
    await act(async () => useToastStore.getState().show('Address copied', 'success'));

    expect(screen.getByTestId('toast-banner')).toBeTruthy();
    expect(screen.getByText('Address copied')).toBeTruthy();
    // iOS overlay window: shown over native sheets, but not modal to VoiceOver.
    expect(screen.root!.queryAll(node => node.props.accessibilityContainerViewIsModal === false).length).toBeGreaterThan(0);
    await act(async () => useToastStore.setState({ toast: null }));
  });

  it('lets an error banner be dismissed early', async () => {
    await renderHost();
    await act(async () => useToastStore.getState().show('Couldn’t open Gnoscan', 'error'));

    await fireEvent.press(screen.getByRole('button', { name: 'Dismiss' }));
    expect(useToastStore.getState().toast).toBeNull();
  });
});

describe('ToastHost haptics', () => {
  it('plays success and error haptics for those toasts only', async () => {
    const play = jest.fn();

    await render(<SafeAreaProvider initialMetrics={metrics}><HapticsContext value={play}><ToastHost /></HapticsContext></SafeAreaProvider>);
    await act(async () => useToastStore.getState().show('Only the address was used', 'info'));
    expect(play).not.toHaveBeenCalled();
    await act(async () => useToastStore.getState().show('Failed', 'error'));
    await act(async () => useToastStore.getState().show('Transaction confirmed', 'success'));
    expect(play.mock.calls).toEqual([[HapticKind.ERROR], [HapticKind.SUCCESS]]);
    useToastStore.setState({ toast: null });
  });
});
