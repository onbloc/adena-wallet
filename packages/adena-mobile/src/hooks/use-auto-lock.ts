import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { APP_CONFIG } from '../config/app';
import { readElapsedRealtimeMs } from '../infrastructure/clock/monotonic-clock';
import { SessionStatus, useSessionStore } from '../stores/session.store';
import { shouldAutoLock } from './auto-lock-policy';
import { useLockWallet } from './use-lock-wallet';

const IDLE_CHECK_INTERVAL_MS = 15 * 1000;

// `elapsed` is the native boot clock (the wall clock can be set back). `local` stops while the device
// sleeps, so it only serves the foreground idle check when the native clock is unavailable.
interface Stamp {
  elapsed: number | null;
  local: number;
}

const takeStamp = (): Stamp => ({ elapsed: readElapsedRealtimeMs(), local: performance.now() });

const isExpired = (since: Stamp, now: Stamp): boolean => since.elapsed !== null && now.elapsed !== null
  ? shouldAutoLock(since.elapsed, now.elapsed, APP_CONFIG.autoLockMs)
  : shouldAutoLock(since.local, now.local, APP_CONFIG.autoLockMs);

// Locks after the auto-lock window without touches, after that long in the background, or when the root unmounts.
// Returns the handler the root view calls on every touch.
export const useAutoLock = (): (() => void) => {
  const lockWallet = useLockWallet();
  const status = useSessionStore(state => state.status);
  const lastActiveAtRef = useRef<Stamp>({ elapsed: null, local: 0 });
  const backgroundedAtRef = useRef<Stamp | null>(null);

  const lockIfUnlocked = useCallback((expired: boolean) => {
    if (expired && useSessionStore.getState().status === SessionStatus.UNLOCKED) {
      lockWallet();
    }
  }, [lockWallet]);

  // Android can destroy the activity but keep this JS context, session included, while nothing measures the time away.
  // Locking while LOCKED rejects an unlock still in progress; one that slipped through is locked on the next mount.
  useLayoutEffect(() => {
    lockIfUnlocked(true);

    return (): void => {
      const { status: current } = useSessionStore.getState();

      if (current === SessionStatus.UNLOCKED || current === SessionStatus.LOCKED) {
        lockWallet();
      }
    };
  }, [lockIfUnlocked, lockWallet]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        backgroundedAtRef.current = takeStamp();
        return;
      }

      if (state === 'active' && backgroundedAtRef.current !== null) {
        const backgroundedAt = backgroundedAtRef.current;

        backgroundedAtRef.current = null;
        const now = takeStamp();
        // Without the native clock the time away is unknown, so any return locks.
        const unmeasured = backgroundedAt.elapsed === null || now.elapsed === null;

        // Returning is not a touch: the idle time before backgrounding still counts.
        lockIfUnlocked(unmeasured || isExpired(backgroundedAt, now) || isExpired(lastActiveAtRef.current, now));
      }
    });

    return (): void => subscription.remove();
  }, [lockIfUnlocked]);

  // JS timers pause in the background and may fire before the app is active again; the AppState check covers that period.
  useEffect(() => {
    if (status !== SessionStatus.UNLOCKED) {
      return;
    }

    // An earlier background stay must not judge a new session; one unlocked in the background starts its stay now.
    backgroundedAtRef.current = AppState.currentState === 'background' ? takeStamp() : null;
    lastActiveAtRef.current = takeStamp();
    const timer = setInterval(() => {
      if (backgroundedAtRef.current === null) {
        lockIfUnlocked(isExpired(lastActiveAtRef.current, takeStamp()));
      }
    }, IDLE_CHECK_INTERVAL_MS);

    return (): void => clearInterval(timer);
  }, [lockIfUnlocked, status]);

  return useCallback(() => {
    lastActiveAtRef.current = takeStamp();
  }, []);
};
