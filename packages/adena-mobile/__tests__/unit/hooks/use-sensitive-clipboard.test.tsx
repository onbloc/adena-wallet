import Clipboard from '@react-native-clipboard/clipboard';
import { act, cleanup, renderHook } from '@testing-library/react-native';
import { AppState, AppStateStatus, Platform } from 'react-native';

import { SENSITIVE_CLIPBOARD_TTL_MS, useSensitiveClipboard } from '../../../src/hooks/use-sensitive-clipboard';
import { useToastStore } from '../../../src/stores/toast.store';

const SECRET = 'abandon ability able about above absent absorb abstract absurd abuse access accident';

const mockNative = { current: null as { setSensitiveString: jest.Mock; cancelExpiry: jest.Mock } | null };
const createNative = () => ({ setSensitiveString: jest.fn(), cancelExpiry: jest.fn() });

jest.mock('../../../src/native/NativeAdenaSecureClipboard', () => ({
  __esModule: true,
  get default() {
    return mockNative.current;
  },
}));

describe('useSensitiveClipboard', () => {
  let appStateListeners: ((state: AppStateStatus) => void)[];
  const emitAppState = (state: AppStateStatus): void => appStateListeners.forEach(listener => listener(state));

  beforeEach(() => {
    jest.useFakeTimers();
    appStateListeners = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
      appStateListeners.push(handler as (state: AppStateStatus) => void);
      return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
    useToastStore.setState({ toast: null });
    mockNative.current = null;
  });

  afterEach(async () => {
    await cleanup();
    jest.useRealTimers();
    jest.restoreAllMocks();
    jest.mocked(Clipboard.setString).mockClear();
    jest.mocked(Clipboard.getString).mockReset().mockResolvedValue('');
  });

  const renderAndCopy = async (ttlMs?: number) => {
    const hook = await renderHook(({ ttl }: { ttl?: number }) => useSensitiveClipboard(ttl), { initialProps: { ttl: ttlMs } });

    await act(async () => hook.result.current.copy(SECRET, 'Copied'));
    expect(Clipboard.setString).toHaveBeenLastCalledWith(SECRET);
    return hook;
  };

  it('copies the secret and shows a toast', async () => {
    await renderAndCopy();

    expect(Clipboard.setString).toHaveBeenCalledTimes(1);
    expect(useToastStore.getState().toast).toMatchObject({ message: 'Copied', tone: 'success' });
  });

  it('wipes the secret when the TTL fires while active and the clipboard still holds it', async () => {
    await renderAndCopy();
    jest.mocked(Clipboard.getString).mockResolvedValue(SECRET);

    await act(async () => jest.advanceTimersByTime(SENSITIVE_CLIPBOARD_TTL_MS));

    expect(Clipboard.setString).toHaveBeenLastCalledWith('');
    expect(Clipboard.setString).toHaveBeenCalledTimes(2);
  });

  it('leaves replaced clipboard content alone when the TTL fires', async () => {
    await renderAndCopy();
    jest.mocked(Clipboard.getString).mockResolvedValue('something else');

    await act(async () => jest.advanceTimersByTime(SENSITIVE_CLIPBOARD_TTL_MS));

    expect(Clipboard.setString).toHaveBeenCalledTimes(1);
  });

  it('keeps the secret while the app is only inactive', async () => {
    await renderAndCopy();

    await act(async () => emitAppState('inactive'));
    await act(async () => jest.advanceTimersByTime(SENSITIVE_CLIPBOARD_TTL_MS - 1));

    expect(Clipboard.setString).toHaveBeenCalledTimes(1);
  });

  it('wipes the secret on background, since nothing would clear it at the deadline there', async () => {
    const { result } = await renderAndCopy();

    expect(result.current.clearNotice).toBe('The clipboard clears in 60 seconds or when you leave Adena.');
    await act(async () => emitAppState('background'));
    expect(Clipboard.setString).toHaveBeenLastCalledWith('');

    // Remaining backgrounded past the deadline leaves nothing to clean up.
    await act(async () => jest.advanceTimersByTime(SENSITIVE_CLIPBOARD_TTL_MS));
    await act(async () => emitAppState('active'));
    expect(Clipboard.setString).toHaveBeenCalledTimes(2);
  });

  it('wipes on background a secret whose expiry was deferred while inactive', async () => {
    await renderAndCopy();

    await act(async () => emitAppState('inactive'));
    await act(async () => jest.advanceTimersByTime(SENSITIVE_CLIPBOARD_TTL_MS));
    expect(Clipboard.setString).toHaveBeenCalledTimes(1);
    await act(async () => emitAppState('background'));
    expect(Clipboard.setString).toHaveBeenLastCalledWith('');
  });

  it('defers an expiry missed while inactive to the next active, then forgets the secret', async () => {
    await renderAndCopy();
    await act(async () => emitAppState('inactive'));
    await act(async () => jest.advanceTimersByTime(SENSITIVE_CLIPBOARD_TTL_MS));
    expect(Clipboard.getString).not.toHaveBeenCalled();
    expect(Clipboard.setString).toHaveBeenCalledTimes(1);

    jest.mocked(Clipboard.getString).mockResolvedValue(SECRET);
    await act(async () => emitAppState('active'));
    expect(Clipboard.setString).toHaveBeenLastCalledWith('');
    expect(Clipboard.setString).toHaveBeenCalledTimes(2);

    await act(async () => emitAppState('inactive'));
    await act(async () => emitAppState('active'));
    expect(Clipboard.getString).toHaveBeenCalledTimes(1);
    expect(Clipboard.setString).toHaveBeenCalledTimes(2);
  });

  it('does not wipe unrelated content on the next active after a missed expiry', async () => {
    await renderAndCopy();
    await act(async () => emitAppState('inactive'));
    await act(async () => jest.advanceTimersByTime(SENSITIVE_CLIPBOARD_TTL_MS));

    jest.mocked(Clipboard.getString).mockResolvedValue('something else');
    await act(async () => emitAppState('active'));

    expect(Clipboard.setString).toHaveBeenCalledTimes(1);
  });

  it('clear() wipes immediately inside the window and cancels the timer', async () => {
    const { result } = await renderAndCopy();

    await act(async () => result.current.clear());
    expect(Clipboard.setString).toHaveBeenLastCalledWith('');
    expect(Clipboard.getString).not.toHaveBeenCalled();

    await act(async () => jest.advanceTimersByTime(SENSITIVE_CLIPBOARD_TTL_MS));
    expect(Clipboard.setString).toHaveBeenCalledTimes(2);
  });

  it('clear() after the window only wipes the secret if the clipboard still holds it', async () => {
    const { result } = await renderAndCopy();

    jest.setSystemTime(Date.now() + SENSITIVE_CLIPBOARD_TTL_MS);
    jest.mocked(Clipboard.getString).mockResolvedValue('something else');
    await act(async () => result.current.clear());

    expect(Clipboard.setString).toHaveBeenCalledTimes(1);
  });

  it('wipes on unmount inside the window', async () => {
    const { unmount } = await renderAndCopy();

    await act(async () => emitAppState('background'));
    await unmount();

    expect(Clipboard.setString).toHaveBeenLastCalledWith('');
    expect(Clipboard.setString).toHaveBeenCalledTimes(2);
  });

  it('does not wipe on unmount once the window has passed', async () => {
    const { unmount } = await renderAndCopy();

    jest.setSystemTime(Date.now() + SENSITIVE_CLIPBOARD_TTL_MS);
    await unmount();

    expect(Clipboard.setString).toHaveBeenCalledTimes(1);
  });

  it('does not wipe when a re-render changes the TTL', async () => {
    const { rerender } = await renderAndCopy();

    await rerender({ ttl: SENSITIVE_CLIPBOARD_TTL_MS * 2 });

    expect(Clipboard.setString).toHaveBeenCalledTimes(1);
  });

  describe('native sensitive copy', () => {
    it('keeps the native expiry armed when the clip cannot be read at the deadline', async () => {
      mockNative.current = createNative();
      const { result } = await renderHook(() => useSensitiveClipboard());

      await act(async () => result.current.copy(SECRET, 'Copied'));
      // Android 10+ reads '' while input focus is gone (e.g. the notification drawer), with AppState still active.
      jest.mocked(Clipboard.getString).mockResolvedValue('');
      await act(async () => jest.advanceTimersByTime(SENSITIVE_CLIPBOARD_TTL_MS));

      expect(Clipboard.setString).not.toHaveBeenCalled();
      expect(mockNative.current.cancelExpiry).not.toHaveBeenCalled();
    });

    it('cancels the native expiry once the clip is verified as replaced', async () => {
      mockNative.current = createNative();
      const { result } = await renderHook(() => useSensitiveClipboard());

      await act(async () => result.current.copy(SECRET, 'Copied'));
      jest.mocked(Clipboard.getString).mockResolvedValue('something else');
      await act(async () => jest.advanceTimersByTime(SENSITIVE_CLIPBOARD_TTL_MS));

      expect(Clipboard.setString).not.toHaveBeenCalled();
      expect(mockNative.current.cancelExpiry).toHaveBeenCalledTimes(1);
    });

    it('marks the secret sensitive through the native module', async () => {
      mockNative.current = createNative();
      const { result } = await renderHook(() => useSensitiveClipboard());

      await act(async () => result.current.copy(SECRET, 'Copied'));
      expect(mockNative.current.setSensitiveString).toHaveBeenCalledWith(SECRET, SENSITIVE_CLIPBOARD_TTL_MS);
      expect(Clipboard.setString).not.toHaveBeenCalled();
      expect(useToastStore.getState().toast).toMatchObject({ message: 'Copied', tone: 'success' });
    });

    it.each([
      ['ios', 'The clipboard clears in 60 seconds.'],
      // Android 10+ hides the clip from a backgrounded app, so the expiry cannot be promised there.
      ['android', 'The clipboard clears in 60 seconds. If you leave Adena, it may stay until you return.'],
    ] as const)('says when the native copy clears on %s', async (os, notice) => {
      jest.replaceProperty(Platform, 'OS', os);
      mockNative.current = createNative();
      const { result } = await renderHook(() => useSensitiveClipboard());

      expect(result.current.clearNotice).toBe(notice);
    });

    it('keeps the background, deferred-active and unmount handling', async () => {
      mockNative.current = createNative();
      const { result, unmount } = await renderHook(() => useSensitiveClipboard());

      await act(async () => result.current.copy(SECRET, 'Copied'));
      // The native copy expires on its own, so backgrounding keeps it pasteable elsewhere.
      await act(async () => emitAppState('background'));
      await act(async () => jest.advanceTimersByTime(SENSITIVE_CLIPBOARD_TTL_MS));
      expect(Clipboard.setString).not.toHaveBeenCalled();

      jest.mocked(Clipboard.getString).mockResolvedValue(SECRET);
      await act(async () => emitAppState('active'));
      expect(Clipboard.setString).toHaveBeenLastCalledWith('');

      await act(async () => result.current.copy(SECRET, 'Copied'));
      await unmount();
      expect(Clipboard.setString).toHaveBeenCalledTimes(2);
    });

    it('wipes on background again when a later native copy fails', async () => {
      mockNative.current = createNative();
      const { result } = await renderHook(() => useSensitiveClipboard());

      await act(async () => result.current.copy(SECRET, 'Copied'));
      mockNative.current.setSensitiveString.mockImplementation(() => {
        throw new Error('unavailable');
      });
      await act(async () => result.current.copy(SECRET, 'Copied'));
      expect(Clipboard.setString).toHaveBeenCalledWith(SECRET);

      await act(async () => emitAppState('background'));
      expect(Clipboard.setString).toHaveBeenLastCalledWith('');
    });

    it('falls back to the plain clipboard when the module throws', async () => {
      mockNative.current = createNative();
      mockNative.current.setSensitiveString.mockImplementation(() => {
        throw new Error('unavailable');
      });
      const { result } = await renderHook(() => useSensitiveClipboard());

      await act(async () => result.current.copy(SECRET, 'Copied'));
      expect(Clipboard.setString).toHaveBeenCalledWith(SECRET);
      // The plain fallback has no expiry, so it is wiped on background.
      await act(async () => emitAppState('background'));
      expect(Clipboard.setString).toHaveBeenLastCalledWith('');
    });
  });

  describe('native expiry cancel', () => {
    const throwingCancel = (): void => {
      mockNative.current!.cancelExpiry.mockImplementation(() => {
        throw new Error('unavailable');
      });
    };

    const renderNativeAndCopy = async (failCopy = false) => {
      mockNative.current = createNative();

      if (failCopy) {
        mockNative.current.setSensitiveString.mockImplementation(() => {
          throw new Error('unavailable');
        });
      }

      const hook = await renderHook(() => useSensitiveClipboard());

      await act(async () => hook.result.current.copy(SECRET, 'Copied'));
      return hook;
    };

    it.each([false, true])('clear() wipes and cancels the native expiry (cancel throws: %s)', async (throws) => {
      const { result } = await renderNativeAndCopy();

      if (throws) {
        throwingCancel();
      }

      await act(async () => result.current.clear());
      expect(Clipboard.setString).toHaveBeenLastCalledWith('');
      expect(mockNative.current!.cancelExpiry).toHaveBeenCalled();
    });

    it.each([false, true])('the TTL wipe cancels the native expiry (cancel throws: %s)', async (throws) => {
      await renderNativeAndCopy();

      if (throws) {
        throwingCancel();
      }

      jest.mocked(Clipboard.getString).mockResolvedValue(SECRET);

      await act(async () => jest.advanceTimersByTime(SENSITIVE_CLIPBOARD_TTL_MS));
      expect(Clipboard.setString).toHaveBeenLastCalledWith('');
      expect(mockNative.current!.cancelExpiry).toHaveBeenCalled();
    });

    it('cancels the native expiry when the TTL finds replaced content', async () => {
      await renderNativeAndCopy();
      jest.mocked(Clipboard.getString).mockResolvedValue('something else');

      await act(async () => jest.advanceTimersByTime(SENSITIVE_CLIPBOARD_TTL_MS));
      expect(Clipboard.setString).not.toHaveBeenCalled();
      expect(mockNative.current!.cancelExpiry).toHaveBeenCalled();
    });

    it('cancels the native expiry when the next active finds replaced content', async () => {
      await renderNativeAndCopy();
      await act(async () => emitAppState('background'));
      await act(async () => jest.advanceTimersByTime(SENSITIVE_CLIPBOARD_TTL_MS));
      expect(mockNative.current!.cancelExpiry).not.toHaveBeenCalled();

      jest.mocked(Clipboard.getString).mockResolvedValue('something else');
      await act(async () => emitAppState('active'));
      expect(Clipboard.setString).not.toHaveBeenCalled();
      expect(mockNative.current!.cancelExpiry).toHaveBeenCalled();
    });

    it.each([false, true])('the background wipe cancels the native expiry (cancel throws: %s)', async (throws) => {
      await renderNativeAndCopy(true);

      if (throws) {
        throwingCancel();
      }

      await act(async () => emitAppState('background'));
      expect(Clipboard.setString).toHaveBeenLastCalledWith('');
      expect(mockNative.current!.cancelExpiry).toHaveBeenCalled();
    });

    it.each([false, true])('the unmount wipe cancels the native expiry (cancel throws: %s)', async (throws) => {
      const { unmount } = await renderNativeAndCopy();

      if (throws) {
        throwingCancel();
      }

      await unmount();
      expect(Clipboard.setString).toHaveBeenLastCalledWith('');
      expect(mockNative.current!.cancelExpiry).toHaveBeenCalled();
    });

    it('keeps the native expiry armed when unmounting past the window', async () => {
      const { unmount } = await renderNativeAndCopy();

      await act(async () => emitAppState('background'));
      jest.setSystemTime(Date.now() + SENSITIVE_CLIPBOARD_TTL_MS);

      await unmount();
      expect(Clipboard.setString).not.toHaveBeenCalled();
      expect(mockNative.current!.cancelExpiry).not.toHaveBeenCalled();
    });
  });
});
