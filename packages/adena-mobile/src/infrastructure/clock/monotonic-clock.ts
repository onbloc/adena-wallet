import NativeAdenaMonotonicClock from '../../native/NativeAdenaMonotonicClock';

// null when the native clock is missing or fails.
export const readElapsedRealtimeMs = (): number | null => {
  try {
    const elapsed = NativeAdenaMonotonicClock?.elapsedRealtimeMs();

    return typeof elapsed === 'number' && Number.isFinite(elapsed) ? elapsed : null;
  }
  catch {
    return null;
  }
};

// Readings only compare between equal boot ids.
export interface MonotonicClock {
  elapsedMs(): number;
  bootId(): string;
}

// '' when unreadable. A non-string would not survive the saved record, restarting the wait on every check.
const readNativeBootId = (): string => {
  try {
    const bootId: unknown = NativeAdenaMonotonicClock?.bootId();

    return typeof bootId === 'string' ? bootId : '';
  }
  catch {
    return '';
  }
};

// Without the native clock this process counts as its own boot.
export const createDeviceClock = (): MonotonicClock => {
  const processId = `process-${Math.random().toString(36).slice(2)}`;
  // Sticky, so one boot id never covers readings of both clocks. Read elapsedMs() before bootId().
  let unavailable = false;
  // Read once: a later failed read must not switch the id and restart a wait.
  let nativeBootId: string | undefined;

  return {
    elapsedMs: (): number => {
      const elapsed = unavailable ? null : readElapsedRealtimeMs();

      unavailable = elapsed === null;
      return elapsed ?? performance.now();
    },
    bootId: (): string => {
      if (unavailable || !NativeAdenaMonotonicClock) {
        return processId;
      }

      nativeBootId ??= readNativeBootId();
      return nativeBootId;
    },
  };
};

// One per JS runtime: every limiter must read the same process id.
export const deviceClock = createDeviceClock();
