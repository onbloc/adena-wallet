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
