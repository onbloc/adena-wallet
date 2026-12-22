import { useEffect, useRef } from 'react';

import { isOnTop, OnTopNavigation } from './use-when-on-top';

// A screenshot is reported after it was taken, when its screen may have hidden the secret or been left already.
export const EXPOSURE_GRACE_MS = 1_000;

const exposures = new Set<() => boolean>();
let lastExposedAt = -EXPOSURE_GRACE_MS;

const markExposureEnd = (): void => {
  lastExposedAt = Date.now();
};

export const wasSecretExposed = (): boolean =>
  Array.from(exposures).some(isExposed => isExposed()) || Date.now() - lastExposedAt < EXPOSURE_GRACE_MS;

// Registers a screen holding a secret in clear, for `ScreenshotWarningHost`. `shown`: the secret is on screen now.
export const useScreenshotWarning = (navigation: OnTopNavigation, routeKey: string, shown: boolean): void => {
  const shownRef = useRef(shown);

  shownRef.current = shown;

  // Ends when the secret is hidden or the screen goes away.
  useEffect(() => (shown ? markExposureEnd : undefined), [shown]);

  useEffect(() => {
    // Its own sheet over the screen leaves the secret visible behind it.
    const isExposed = (): boolean => shownRef.current && isOnTop(navigation, routeKey, false);
    const unsubscribeBlur = navigation.addListener('blur', () => {
      if (shownRef.current) {
        markExposureEnd();
      }
    });

    exposures.add(isExposed);

    return (): void => {
      exposures.delete(isExposed);
      unsubscribeBlur();
    };
  }, [navigation, routeKey]);
};
