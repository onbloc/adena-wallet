import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import React, { PropsWithChildren } from 'react';
import { AppState, AppStateStatus } from 'react-native';

import { APP_CONFIG } from '../../../src/config/app';
import { AppContainer } from '../../../src/di/container';
import { ContainerProvider } from '../../../src/di/container-provider';
import { useAutoLock } from '../../../src/hooks/use-auto-lock';
import * as monotonicClockModule from '../../../src/native/NativeAdenaMonotonicClock';
import { SessionStatus, useSessionStore } from '../../../src/stores/session.store';

const NativeAdenaMonotonicClock = monotonicClockModule.default!;

describe('useAutoLock', () => {
  let listener: (state: AppStateStatus) => void;
  const remove = jest.fn();
  const initialAppState = AppState.currentState;
  const lock = jest.fn();
  let client: QueryClient;

  // The root mounts before the unlock: a wallet already unlocked on mount is locked.
  const setup = async () => {
    const { status } = useSessionStore.getState();

    if (status === SessionStatus.UNLOCKED) {
      useSessionStore.setState({ status: SessionStatus.LOCKED });
    }

    const hook = await mountRoot();

    await act(async () => useSessionStore.setState({ status }));
    return hook;
  };

  const mountRoot = () => {
    const container = { walletService: { lock } } as unknown as AppContainer;

    client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity } } });
    client.setQueryData(['secret'], 'cached');
    const wrapper = ({ children }: PropsWithChildren) => (
      <ContainerProvider container={container}><QueryClientProvider client={client}>{children}</QueryClientProvider></ContainerProvider>
    );

    return renderHook(() => useAutoLock(), { wrapper });
  };

  const changeAppState = (state: AppStateStatus) => act(async () => {
    AppState.currentState = state;
    listener(state);
  });

  beforeEach(() => {
    jest.useFakeTimers({ now: 1_000_000 });
    lock.mockClear();
    remove.mockClear();
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
      listener = handler as (state: AppStateStatus) => void;

      return { remove } as never;
    });
    useSessionStore.setState({ status: SessionStatus.UNLOCKED });
    AppState.currentState = 'active';
  });

  afterEach(() => {
    AppState.currentState = initialAppState;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('locks after the idle window and clears cached queries', async () => {
    await setup();
    await act(async () => {
      jest.advanceTimersByTime(APP_CONFIG.autoLockMs - 15_000);
    });
    expect(lock).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(15_000);
    });
    expect(lock).toHaveBeenCalledTimes(1);
    expect(useSessionStore.getState().status).toBe(SessionStatus.LOCKED);
    expect(client.getQueryData(['secret'])).toBeUndefined();
  });

  it('postpones the lock on every touch', async () => {
    const { result } = await setup();

    await act(async () => {
      jest.advanceTimersByTime(APP_CONFIG.autoLockMs - 30_000);
    });
    await act(async () => result.current());
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    expect(lock).not.toHaveBeenCalled();
  });

  it('does not run the idle timer while locked', async () => {
    useSessionStore.setState({ status: SessionStatus.LOCKED });
    await setup();
    await act(async () => {
      jest.advanceTimersByTime(APP_CONFIG.autoLockMs * 2);
    });
    expect(lock).not.toHaveBeenCalled();
  });

  it('locks on return from a long background stay', async () => {
    await setup();
    await changeAppState('background');
    jest.setSystemTime(Date.now() + APP_CONFIG.autoLockMs);
    await changeAppState('active');
    expect(lock).toHaveBeenCalledTimes(1);
  });

  it('stays unlocked after a short background stay', async () => {
    await setup();
    await changeAppState('background');
    jest.setSystemTime(Date.now() + 1000);
    await changeAppState('inactive');
    await changeAppState('active');
    expect(lock).not.toHaveBeenCalled();
  });

  it('counts the idle time before a short background stay', async () => {
    await setup();
    await act(async () => {
      jest.advanceTimersByTime(APP_CONFIG.autoLockMs - 30_000);
    });
    await changeAppState('background');
    jest.setSystemTime(Date.now() + 30_000);
    await changeAppState('active');
    expect(lock).toHaveBeenCalledTimes(1);
  });

  it('keeps the remaining idle time after a short background stay', async () => {
    await setup();
    await act(async () => {
      jest.advanceTimersByTime(APP_CONFIG.autoLockMs - 60_000);
    });
    await changeAppState('background');
    jest.setSystemTime(Date.now() + 1000);
    await changeAppState('active');
    expect(lock).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });
    expect(lock).toHaveBeenCalledTimes(1);
  });

  it('locks when the clock moved backwards while backgrounded', async () => {
    await setup();
    await changeAppState('background');
    jest.setSystemTime(Date.now() - 1000);
    await changeAppState('active');
    expect(lock).toHaveBeenCalledTimes(1);
  });

  describe('with the device clock changed', () => {
    let elapsed: number;

    const pass = (ms: number) => {
      elapsed += ms;
      jest.setSystemTime(Date.now() + ms);
    };

    beforeEach(() => {
      elapsed = 500_000;
      jest.spyOn(NativeAdenaMonotonicClock, 'elapsedRealtimeMs').mockImplementation(() => elapsed);
    });

    it('locks when the clock was set back by less than the background stay', async () => {
      await setup();
      await changeAppState('background');
      pass(30 * 60 * 1000);
      jest.setSystemTime(Date.now() - 28 * 60 * 1000);
      await changeAppState('active');
      expect(lock).toHaveBeenCalledTimes(1);
    });

    it('stays unlocked after a short stay with the clock set far ahead', async () => {
      await setup();
      await changeAppState('background');
      pass(1000);
      jest.setSystemTime(Date.now() + APP_CONFIG.autoLockMs * 10);
      await changeAppState('active');
      expect(lock).not.toHaveBeenCalled();
    });

    it('locks an idle foreground app although the clock was set back', async () => {
      await setup();
      elapsed += APP_CONFIG.autoLockMs;
      jest.setSystemTime(Date.now() - 60 * 60 * 1000);
      await act(async () => {
        jest.advanceTimersByTime(15_000);
      });
      expect(lock).toHaveBeenCalledTimes(1);
    });
  });

  describe.each([
    ['is missing', () => {
      jest.replaceProperty(monotonicClockModule, 'default', null);
    }],
    ['throws', () => {
      jest.spyOn(NativeAdenaMonotonicClock, 'elapsedRealtimeMs').mockImplementation(() => {
        throw new Error('no clock');
      });
    }],
  ])('when the native clock %s', (_name, breakClock) => {
    beforeEach(() => breakClock());

    it('locks on any return from the background', async () => {
      await setup();
      await changeAppState('background');
      await changeAppState('active');
      expect(lock).toHaveBeenCalledTimes(1);
    });

    it('still waits for the idle window in the foreground', async () => {
      const { result } = await setup();

      await act(async () => {
        jest.advanceTimersByTime(APP_CONFIG.autoLockMs - 30_000);
      });
      await act(async () => result.current());
      await act(async () => {
        jest.advanceTimersByTime(APP_CONFIG.autoLockMs - 15_000);
      });
      expect(lock).not.toHaveBeenCalled();
      await act(async () => {
        jest.advanceTimersByTime(15_000);
      });
      expect(lock).toHaveBeenCalledTimes(1);
    });
  });

  it('locks on return when the clock fails only while leaving', async () => {
    const read = jest.spyOn(NativeAdenaMonotonicClock, 'elapsedRealtimeMs');

    await setup();
    read.mockImplementationOnce(() => {
      throw new Error('no clock');
    });
    await changeAppState('background');
    await changeAppState('active');
    expect(lock).toHaveBeenCalledTimes(1);
  });

  it('ignores activation without a prior background event and when already locked', async () => {
    await setup();
    await changeAppState('active');
    await act(async () => useSessionStore.setState({ status: SessionStatus.EMPTY }));
    await changeAppState('background');
    jest.setSystemTime(Date.now() + APP_CONFIG.autoLockMs * 2);
    await changeAppState('active');
    expect(lock).not.toHaveBeenCalled();
  });

  it('leaves an overdue idle check to the activation handler while backgrounded', async () => {
    await setup();
    await changeAppState('background');
    await act(async () => {
      jest.advanceTimersByTime(APP_CONFIG.autoLockMs * 2);
    });
    expect(lock).not.toHaveBeenCalled();
    await changeAppState('active');
    expect(lock).toHaveBeenCalledTimes(1);
  });

  it('does not lock again for a background stay that ended before the unlock', async () => {
    await setup();
    await changeAppState('background');
    jest.setSystemTime(Date.now() + APP_CONFIG.autoLockMs * 2);
    await act(async () => useSessionStore.setState({ status: SessionStatus.LOCKED }));
    await act(async () => useSessionStore.setState({ status: SessionStatus.UNLOCKED }));
    await changeAppState('active');
    expect(lock).not.toHaveBeenCalled();
  });

  describe.each([
    ['with the native clock', () => undefined],
    ['without the native clock', () => {
      jest.replaceProperty(monotonicClockModule, 'default', null);
    }],
  ])('when the unlock finishes in the background, %s', (_name, prepare) => {
    const unlockInBackground = async () => {
      prepare();
      useSessionStore.setState({ status: SessionStatus.LOCKED });
      const hook = await setup();

      await changeAppState('background');
      await act(async () => useSessionStore.setState({ status: SessionStatus.UNLOCKED }));
      jest.setSystemTime(Date.now() + APP_CONFIG.autoLockMs);
      return hook;
    };

    it('locks on return after a long stay', async () => {
      await unlockInBackground();
      await changeAppState('active');
      expect(lock).toHaveBeenCalledTimes(1);
    });

    it('locks even with a touch right after the return', async () => {
      const { result } = await unlockInBackground();

      await changeAppState('active');
      await act(async () => result.current());
      expect(lock).toHaveBeenCalledTimes(1);
    });

    it('locks even with a touch delivered before the activation event', async () => {
      const { result } = await unlockInBackground();

      await act(async () => result.current());
      await changeAppState('active');
      expect(lock).toHaveBeenCalledTimes(1);
    });
  });

  it('takes no background stamp for an unlock that finishes while inactive', async () => {
    useSessionStore.setState({ status: SessionStatus.LOCKED });
    jest.replaceProperty(monotonicClockModule, 'default', null);
    await setup();
    await changeAppState('inactive');
    await act(async () => useSessionStore.setState({ status: SessionStatus.UNLOCKED }));
    await changeAppState('active');
    expect(lock).not.toHaveBeenCalled();
  });

  describe('when the root unmounts but the JS context stays', () => {
    it('locks an unlocked wallet and clears cached queries', async () => {
      const { unmount } = await setup();

      await changeAppState('background');
      await unmount();
      expect(lock).toHaveBeenCalledTimes(1);
      expect(useSessionStore.getState().status).toBe(SessionStatus.LOCKED);
      expect(client.getQueryData(['secret'])).toBeUndefined();
    });

    it('stays locked when the root mounts again', async () => {
      const { unmount } = await setup();

      await changeAppState('background');
      await unmount();
      jest.setSystemTime(Date.now() + 60 * 60 * 1000);
      AppState.currentState = 'active';
      await mountRoot();
      expect(useSessionStore.getState().status).toBe(SessionStatus.LOCKED);
    });

    it('rejects an unlock still in progress', async () => {
      useSessionStore.setState({ status: SessionStatus.LOCKED });
      const { unmount } = await setup();

      expect(lock).not.toHaveBeenCalled();
      await unmount();
      expect(lock).toHaveBeenCalledTimes(1);
      expect(useSessionStore.getState().status).toBe(SessionStatus.LOCKED);
    });

    it('locks on the next mount when an unlock finished with no root', async () => {
      useSessionStore.setState({ status: SessionStatus.LOCKED });
      const { unmount } = await setup();

      await unmount();
      lock.mockClear();
      useSessionStore.setState({ status: SessionStatus.UNLOCKED });
      await mountRoot();
      expect(lock).toHaveBeenCalledTimes(1);
      expect(useSessionStore.getState().status).toBe(SessionStatus.LOCKED);
    });

    it('leaves onboarding as it is', async () => {
      useSessionStore.setState({ status: SessionStatus.EMPTY });
      const { unmount } = await setup();

      await unmount();
      await mountRoot();
      expect(lock).not.toHaveBeenCalled();
      expect(useSessionStore.getState().status).toBe(SessionStatus.EMPTY);
    });
  });

  it('removes the AppState subscription on unmount', async () => {
    const { unmount } = await setup();

    await unmount();
    expect(remove).toHaveBeenCalled();
  });
});
